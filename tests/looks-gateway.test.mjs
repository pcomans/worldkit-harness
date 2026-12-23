import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CATALOGUE } from "../pipeline/lib/look-file.mjs";
import { gatewayRequest, gatewayFanOut } from "../tools/lib/looks-gateway.mjs";

function bundle(dir) {
  const put = (file, bytes) => {
    writeFileSync(join(dir, file), bytes);
    return createHash("sha256").update(bytes).digest("hex");
  };
  const files = Object.fromEntries(
    ["plan.png", "aerial.jpg", "catalogue.md", "facts.txt", "answer-skeleton.json", "basis-skeleton.json"].map(
      (f) => [f, put(f, "contents of " + f)],
    ),
  );
  const catalogue = "contents of catalogue.md\n## What you write\nKeep this heading verbatim.";
  files["catalogue.md"] = put("catalogue.md", catalogue);
  mkdirSync(join(dir, "photos"));
  const photos = ["a.jpg", "b.jpg"].map((file) => ({
    file,
    path: "photos/" + file,
    mark: { marked_sha256: put("photos/" + file, "marked " + file) },
  }));
  put("manifest.json", JSON.stringify({ files, photos, catalogue_version: "1.5" }));
  assert.throws(() => gatewayRequest(dir), /catalogue_version/);
  put("manifest.json", JSON.stringify({ files, photos, catalogue_version: CATALOGUE.version }));
  return { put, catalogue };
}

test("the serialized request carries the plan, every marked street, aerial and catalogue", () => {
  const dir = mkdtempSync(join(tmpdir(), "looks-gateway-"));
  const { put, catalogue } = bundle(dir);
  const body = JSON.parse(gatewayRequest(dir));
  const parts = body.messages[0].content;
  assert.ok(parts.some(part => part.text?.includes("recognizable")));
  put("PROMPT.md", "Obsolete instructions");
  assert.deepEqual(JSON.parse(gatewayRequest(dir)), body);
  assert.deepEqual(
    parts.filter((x) => x.type === "image_url").map((x) => Buffer.from(x.image_url.url.split(",")[1], "base64").toString()),
    ["contents of plan.png", "marked a.jpg", "marked b.jpg", "contents of aerial.jpg"],
  );
  assert.ok(parts.some(part => part.text === "catalogue.md\n" + catalogue));
  assert.doesNotMatch(parts.map(part => part.text).join("\n"), /lower_part|other_faces/);
  const evidence = body.response_format.json_schema.schema.properties.basis.properties;
  assert.match(evidence.second_part.description, /observed absence.*filename/u);
  assert.match(evidence.window_arrangement.properties.base.description, /cannot_tell/u);
  assert.match(parts.at(-1).text, /second_part.*a.jpg/u);
  put("photos/b.jpg", "wrong view");
  assert.throws(() => gatewayRequest(dir), /b.jpg/);
});

test("a billed response missing its choice or message is recorded and never retried", async t => {
  const old = process.env.AI_GATEWAY_API_KEY;
  t.after(() => {
    if (old === undefined) delete process.env.AI_GATEWAY_API_KEY;
    else process.env.AI_GATEWAY_API_KEY = old;
  });
  process.env.AI_GATEWAY_API_KEY = "unused";
  for (const choices of [[], [{ finish_reason: "stop" }], undefined]) {
    const batch = mkdtempSync(join(tmpdir(), "looks-gateway-"));
    const dir = join(batch, "bundles", "b1");
    mkdirSync(dir, { recursive: true });
    bundle(dir);
    let count = 0;
    const run = () => gatewayFanOut({
      batch, ids: ["b1"], tag: "check",
      fetchImpl: async (_, { body }) => {
        count++;
        return Response.json({ model: JSON.parse(body).model, id: "mock", choices,
          usage: { prompt_tokens: 1, completion_tokens: 1, cost: "0.10" } });
      },
    });
    const first = await run();
    assert.equal(count, 1);
    assert.match(first.fault, /incomplete.*reply/i);
    assert.equal(JSON.parse(readFileSync(join(dir, "run-gateway-check-1/gateway.json"))).cost, 0.1);
    assert.equal((await run()).fault, first.fault);
    assert.equal(count, 1);
  }
});
