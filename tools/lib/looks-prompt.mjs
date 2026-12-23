// The one look prompt (PHP-369): the `look-prompt` block of docs/LOOKS.md, a four-backtick fence so the prompt's own
// ```json example does not end it.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CATALOGUE, roofConflictMessage } from "../../pipeline/lib/look-file.mjs";

// A valid answer can still leave the building at grey massing.
export function clearReference(answer) {
  return answer === "yes";
}

export function catalogueMismatch(manifest) {
  if (manifest.catalogue_version !== CATALOGUE.version)
    return `manifest.json catalogue_version ${manifest.catalogue_version} differs from ${CATALOGUE.version}. Regenerate the bundle before dispatch.`;
  return null;
}

const BLOCK = /^````text look-prompt\n([\s\S]*?)\n````$/mu;

/** The block's text from <harness>/docs/LOOKS.md; throws when there is not exactly one block. */
export function readLookPrompt(harness) {
  const md = readFileSync(join(harness, "docs/LOOKS.md"), "utf8");
  const found = md.match(new RegExp(BLOCK.source, "gmu")) ?? [];
  if (found.length !== 1) throw new Error(`${harness}/docs/LOOKS.md: ${found.length} look-prompt blocks (a four-backtick \`\`\`\`text look-prompt fence), expected exactly one: nothing made`);
  const text = BLOCK.exec(md)[1];
  if (!/Finish by returning one line:/u.test(text.split("\n").at(-1))) throw new Error(`${harness}/docs/LOOKS.md: the look-prompt block does not end with its "Finish by returning one line" line: it is cut or edited`);
  return text;
}

// Freeze one prompt per dispatch. Keep the historical trailing newline for run fingerprints.
export function writerPrompt(harness = join(import.meta.dirname, "../..")) {
  const text = readLookPrompt(harness) + "\n";
  return { text, sha256: createHash("sha256").update(text).digest("hex") };
}

// Format the same catalogue for the file and Gateway writers. All answer
// instructions, including the labels and definitions, come from the kit.
export function catalogueText(cat) {
  const lines = [`# Building looks · Catalogue ${cat.version}`, "", "## How to answer", ""];
  for (const rule of cat.general_rules) lines.push(`- ${rule}`);
  for (const pair of cat.forbidden_roof_pairs) lines.push(`- ${roofConflictMessage(pair)}`);
  for (const { id, meaning } of cat.special_answers) lines.push(`- **${id}**. ${meaning}`);
  lines.push("", "## Zones", "");
  for (const [zone, description] of Object.entries(cat.zones)) lines.push(`- **${zone}**. ${description}`);
  const details = cat.second_part_details;
  const example = Object.fromEntries(details.parameters.map(id => [id, { pick: ["<id>"] }]));
  lines.push("", "## Second part", "", details.when, "", details.note, "", "```json",
    JSON.stringify({ second_part_details: example }, null, 2), "```", "", "## Parameters", "");
  for (const p of cat.parameters) {
    const scope = p.zones ? p.zones.join(", ") : p.scope;
    lines.push(`### ${p.id} (${p.select} · ${scope})`, "", p.question, "");
    if (p.how_to_answer) lines.push(p.how_to_answer, "");
    for (const v of p.values) {
      lines.push(`- \`${v.id}\` — **${v.name}**. ${v.definition}${v.hex ? ` (about ${v.hex})` : ""}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}
