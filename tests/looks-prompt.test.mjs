// The look prompt is one text (PHP-369; AGENTS.md, Core tenets): the `look-prompt` block of docs/LOOKS.md,
// which tools/looks-make.mjs copies into each bundle. It carries the visibility rule for shows_building (the one screen of a
// bundle's photos), and no other file in the repository holds a copy of it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { CATALOGUE } from "../pipeline/lib/look-file.mjs";
import { readLookPrompt } from "../tools/lib/looks-prompt.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const block = readLookPrompt(ROOT);

test("docs/LOOKS.md has one look-prompt block", () => {
  assert.ok(block, "no look-prompt block");
  assert.equal(readFileSync(join(ROOT, "docs/LOOKS.md"), "utf8").split("````text look-prompt").length, 2);
});

test("the block's shows_building answers carry the visibility rule: a wall clear, unblocked and about a fifth of the width", () => {
  const sb = block.slice(block.indexOf("Answer in `shows_building`"));
  assert.match(sb, /`"yes"`: .*clearly visible, unblocked and large in the frame \(roughly a fifth of the image width or more\)/);
  assert.match(sb, /`"partly"`: .*small, far, or mostly hidden by trees, vehicles, people or another building/);
  assert.match(sb, /`"no"`: .*cannot be told apart from its neighbours/);
});

test("no other tracked file holds the look prompt (its title line is the marker)", () => {
  const marker = "describe one building with the catalogue";
  const files = execFileSync("git", ["grep", "-l", "-F", marker], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
  assert.deepEqual(files.filter((f) => f !== "docs/LOOKS.md" && f !== "tests/looks-prompt.test.mjs"), []);
});

test("the block is whole: it holds the example, the output rules and ends with the `done` line (a 3-backtick json example does not end it)", () => {
  assert.ok(block.includes("```json"), "the example fence is inside the block");
  assert.ok(block.includes("## What you write"));
  assert.ok(block.split("\n").length >= 60, `${block.split("\n").length} lines`);
  assert.match(block.split("\n").at(-1), /Finish by returning one line: `done`, then the value of `shows_building\.answer`\.$/);
});

test("a block cut at an inner fence, or twice present, is refused, not used", () => {
  const harness = (md) => { const d = mkdtempSync(join(tmpdir(), "worldkit-look-prompt-")); mkdirSync(join(d, "docs")); writeFileSync(join(d, "docs/LOOKS.md"), md); return d; };
  assert.throws(() => readLookPrompt(harness("````text look-prompt\nTask\n```json\n{}\n```\nmore\n````\n")), /does not end with its "Finish by returning one line"/);
  assert.throws(() => readLookPrompt(harness("nothing\n")), /0 look-prompt blocks/);
  const ok = "````text look-prompt\nTask\nFinish by returning one line: `done`.\n````\n";
  assert.throws(() => readLookPrompt(harness(ok + ok)), /2 look-prompt blocks/);
});

test("the catalogue owns the current answer rules", () => {
  assert.deepEqual(CATALOGUE.special_answers.map(s => s.id), ["cannot_tell"]);
  const rules = CATALOGUE.general_rules.join("\n");
  assert.match(rules, /closest.*better_option/);
  assert.match(rules, /name the visible feature and explain what the closest pick misses/i);
  assert.match(CATALOGUE.special_answers[0].meaning, /without `better_option`/);
  assert.match(block, /catalogue.md/);
  assert.doesNotMatch(block.split("A tiny made-up example")[0], /better_option|second_part_details/);
});

test("catalogue Markdown preserves every rule, zone and definition verbatim", async () => {
  const { catalogueText } = await import("../tools/lib/looks-prompt.mjs");
  const cat = structuredClone(CATALOGUE);
  cat.general_rules.push("Do not guess what this synthetic instruction means.");
  const text = catalogueText(cat);
  for (const line of [...cat.general_rules, ...Object.values(cat.zones), ...cat.special_answers.map(s => s.meaning),
    cat.second_part_details.when, cat.second_part_details.note]) assert.ok(text.includes(line), line);
  for (const p of cat.parameters) {
    assert.ok(text.includes("### " + p.id + " ("));
    assert.ok(text.includes(p.question));
    if (p.how_to_answer) assert.ok(text.includes(p.how_to_answer), p.id);
    for (const v of p.values) assert.ok(text.includes(v.definition), p.id + "." + v.id);
  }
  assert.doesNotMatch(text, /\bmissing\b|pick-format|outlined aerial/);
  const roof = cat.parameters.find(p => p.id === "rooftop_features");
  assert.match(roof.how_to_answer, /street photos only/i);
  assert.doesNotMatch(JSON.stringify(roof), /aerial/);
  const details = JSON.parse(text.split("\n```json\n").at(-1).split("\n```")[0]);
  assert.deepEqual(Object.keys(details.second_part_details), cat.second_part_details.parameters);
});

test("the picker sees the catalogue's incompatible roof choices and reason", async () => {
  const { catalogueText } = await import("../tools/lib/looks-prompt.mjs");
  const text = catalogueText(CATALOGUE);
  assert.match(text, /roof_shape=flat.*roof_material=tile.*slope/u);
});
