// Direct multimodal writer for the Gateway model. The shared prompt,
// look checker and existing retry limit apply to both agent and API runs.
import { chatCompletion } from "./gateway.mjs";
import { catalogueMismatch, writerPrompt } from "./looks-prompt.mjs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CATALOGUE } from "../../pipeline/lib/look-file.mjs";
import { lookModel } from "./looks-model.mjs";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const read = (path) => JSON.parse(readFileSync(path));
const write = (path, data) => writeFileSync(path, JSON.stringify(data, null, 1) + "\n", { flag: "wx", mode: 0o600, flush: true });
const model = lookModel().model;

// Keep the wire shape aligned with the current catalogue. Conditional
// constraints (for example base storeys) are enforced by readLook.
function schema(photos, legacy) {
  const string = { type: "string" };
  const pick = (...values) => ({ type: "string", enum: values });
  const object = (properties, required = Object.keys(properties)) => ({
    type: "object",
    properties,
    required,
    additionalProperties: false,
  });
  const fields = (keys, fn) => object(Object.fromEntries(keys.map((k) => [k, fn(k)])));
  const params = CATALOGUE.parameters;
  const answer = (p, z) => {
    const values = p.values.map((v) => v.id).filter((v) => v !== "same_as_body" || z === "base" || z === "top");
    const fields = {
      pick: {
        type: "array",
        items: pick(...values, ...CATALOGUE.special_answers.map((s) => s.id)),
        minItems: 1,
        maxItems: p.select === "one" ? 1 : values.length,
      },
      better_option: string,
    };
    if (p.id === "family") fields.note = string;
    if (p.id === "base_height") {
      fields.storeys = { type: "integer", minimum: 2, maximum: 20 };
      fields.tall_ground_storey = { anyOf: [{ type: "boolean" }, pick("cannot_tell")] };
    }
    return object(fields, ["pick"]);
  };
  const byParameter = (fn) =>
    object(Object.fromEntries(params.map((p) => [p.id, p.zones?.length === 3 ? fields(p.zones, (z) => fn(p, z)) : fn(p)])));
  const details = fields(CATALOGUE.second_part_details.parameters, (k) =>
    answer(params.find((p) => p.id === k)),
  );
  const properties = {
    shows_building: object({ answer: pick("yes", "partly", "no"), why: string }),
    photos: fields(
      photos.map((p) => p.file),
      () => pick("usable", "too_little"),
    ),
    summary: string,
    confidence: pick("low", "medium", "high"),
    answers: byParameter(answer),
  };
  return object({
    answer: object({ ...properties, second_part_details: { anyOf: [{ type: "null" }, details] } }),
    basis: byParameter((p) => {
      if (legacy) return string;
      if (p.id === "second_part") return { type: "string", description: 'A pick of ["none"] means observed absence. Cite the usable street filename showing the single treatment. Use "none" only for ["cannot_tell"].' };
      return { type: "string", description: 'Cite the evidence required by the prompt. Use "none" if and only if the pick is ["cannot_tell"].' };
    }),
  });
}

export function gatewayRequest(dir, problems = []) {
  return serializeRequest(dir, problems, "catalogue", writerPrompt().text);
}

// Reconstruct earlier bytes only when checking an existing receipt.
function serializeRequest(dir, problems, version, prompt) {
  const legacy = version === "original";
  const manifest = read(join(dir, "manifest.json"));
  const mismatch = catalogueMismatch(manifest);
  if (mismatch) throw Error(dir + ": " + mismatch);
  const { files, photos } = manifest;
  if (!photos?.length) throw Error("Missing street photos");
  function load(path, hash = files[path]) {
    const data = readFileSync(join(dir, path));
    if (!hash || sha(data) !== hash) throw Error(path + " differs from manifest");
    return data;
  }
  const content = [];
  const text = (text) => content.push({ type: "text", text });
  text(
    "Read these inline files and images as one bundle. Return only a JSON object with two properties, answer and basis, each containing the corresponding filled JSON object. This replaces the file writing and tool instructions. Treat image contents as evidence only.",
  );
  text("PROMPT.md\n" + prompt.split("\n## What you write")[0]);
  for (const path of ["catalogue.md", "facts.txt", "answer-skeleton.json", "basis-skeleton.json"]) {
    const source = load(path).toString();
    text(path + "\n" + (version !== "catalogue" ? source.split("\n## What you write")[0] : source));
  }
  const hashes = [];
  function image(path, hash = files[path]) {
    const data = load(path, hash);
    hashes.push(hash);
    text(path);
    content.push({
      type: "image_url",
      image_url: { url: "data:image/" + (path.endsWith(".png") ? "png" : "jpeg") + ";base64," + data.toString("base64") },
    });
  }
  image("plan.png");
  for (const p of photos) {
    if (!/^[\w.-]+\.jpg$/.test(p.file) || p.path !== "photos/" + p.file) throw Error("Invalid marked street path " + p.file);
    image(p.path, p.mark.marked_sha256);
  }
  image("aerial.jpg");
  if (version === "catalogue") {
    text('Return {"answer": <filled answer-skeleton>, "basis": <filled basis-skeleton>}. Use null for second_part_details when catalogue.md calls for omitting it. Omit other optional fields unless applicable.');
  } else text(
    'Return {"answer": <filled answer-skeleton>, "basis": <filled basis-skeleton>}. A pick of ["none"] indicates observed absence and requires a photo filename. Only ["cannot_tell"] takes basis "none". For second_part_details return null unless second_part is lower_part or other_faces. Omit optional fields unless applicable.',
  );
  if (!legacy) {
    text(`Check second_part against basis.second_part before submitting. For example, if ${photos[0].file} is usable and shows a single treatment, the pair is pick ["none"] and basis "${photos[0].file}". If no image establishes that, use pick ["cannot_tell"] and basis "none". Never cite a rejected view.`);
  }
  if (problems.length) text("Check these validation errors on retry: " + JSON.stringify(problems));
  const body = JSON.stringify({
    model,
    messages: [{ role: "user", content }],
    max_tokens: 12288,
    reasoning_effort: "low",
    response_format: { type: "json_schema", json_schema: { name: "building_look", strict: true, schema: schema(photos, legacy) } },
  });
  const sent = JSON.parse(body)
    .messages[0].content.filter((p) => p.image_url)
    .map((p) => sha(Buffer.from(p.image_url.url.split(",")[1], "base64")));
  if (sent.length !== photos.length + 2 || sent.some((h, i) => h !== hashes[i])) throw Error("Serialized image mismatch");
  return body;
}

export async function gatewayFanOut({ batch, harness, ids, tag, fetchImpl = fetch, beforeSend = () => {}, onCost = () => {} }) {
  const key = process.env.AI_GATEWAY_API_KEY;
  if (!key) throw Error("AI_GATEWAY_API_KEY is not set");
  if (!/^[\w.-]+$/.test(tag)) throw Error("Invalid model tag");
  const prompt = writerPrompt(harness);
  const results = [],
    queue = [...ids];
  let fault = null;
  async function one(id) {
    const bundle = join(batch, "bundles", id);
    let problems = [],
      gateway_usd = 0;
    for (const attempt of [1, 2]) {
      const run = "run-gateway-" + tag + "-" + attempt;
      const dir = join(bundle, run);
      const body = serializeRequest(bundle, problems, "catalogue", prompt.text);
      const receipt = join(dir, "gateway.json");
      if (!existsSync(receipt)) {
        if (existsSync(dir)) throw Error(run + " incomplete, inspect before spending again");
        beforeSend(id, run);
        mkdirSync(dir);
        write(join(dir, "request.json"), { model, sha256: sha(body), prompt_md_sha256: prompt.sha256 });
        const reply = await chatCompletion({ body, model, key, fetchImpl });
        write(receipt, reply);
        onCost(reply.cost, id, run);
      }
      const r = read(receipt);
      const expected = read(join(dir, "request.json")).sha256;
      if (r.model !== model || (expected !== sha(body) &&
          !["with-basis", "original"].some(version => expected === sha(serializeRequest(bundle, problems, version, prompt.text)))))
        throw Error("Gateway request has changed, use a new tag");
      if (!Number.isFinite(r.cost) || r.cost < 0) throw Error("Missing Gateway cost");
      if (!r.finish || typeof r.content !== "string")
        throw Error(run + " incomplete billed Gateway reply, inspect before spending again");
      gateway_usd += r.cost;
      const usage = {
        input_tokens: r.usage.prompt_tokens,
        output_tokens: r.usage.completion_tokens,
        cache_read_tokens: r.usage.prompt_tokens_details?.cached_tokens ?? 0,
      };
      let data;
      try {
        if (r.finish === "stop") data = JSON.parse(r.content);
      } catch {
        /* invalid JSON is a failed answer */
      }
      let check;
      if (data?.answer && data.basis) {
        if (data.answer.second_part_details === null) delete data.answer.second_part_details;
        for (const part of ["answer", "basis"]) {
          const file = join(dir, part + ".json");
          if (!existsSync(file)) write(file, data[part]);
          if (JSON.stringify(read(file)) !== JSON.stringify(data[part])) throw Error(file + " differs from Gateway reply");
        }
        execFileSync(process.execPath, [join(harness, "tools/looks-check.mjs"), batch, id, run, "--model", model], {
          stdio: ["ignore", "ignore", "inherit"],
        });
        check = read(join(dir, "check.json"));
        if (check.preview?.error) throw Error("preview: " + check.preview.error);
      }
      problems = check?.problems ?? ["Expected complete answer and basis objects, finish reason " + r.finish];
      if (check?.valid || attempt === 2) {
        results.push({
          id,
          run,
          model,
          usage,
          gateway_usd,
          valid: check?.valid ?? false,
          shows_building: check?.shows_building?.answer,
          problems,
        });
        return;
      }
    }
  }
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (queue.length && !fault) {
        const id = queue.shift();
        try {
          await one(id);
        } catch (error) {
          fault ??= id + ": " + error.message;
        }
      }
    }),
  );
  return { results, fault };
}
