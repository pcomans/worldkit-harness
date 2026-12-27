// [Tests and the machine] Lists the harness's commands (npm run tools).
//
// Lists the harness's commands, read from each file's own header comment,
// so the list cannot fall behind the code: one entry per command with what
// it does and how to run it.
//
//   node tools/list.mjs [word…]     (npm run tools -- [word…])
//
// With words, only the entries that mention every word. A command is a
// .mjs or .py file directly in tools/ or pipeline/ whose header shows a usage
// line (`node <its path> …`, `python <its path> …`). A header's first line is `[<group>] <what it
// does>`; a file without one is listed under NO GROUP.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The header of `text`: its leading `//` lines, without the shebang; in Python its
 * leading `#` lines and the docstring under them. */
function header(text) {
  const python = text.match(/^((?:#.*\n)+)"""([^]*?)"""/);
  if (python) return [...python[1].trimEnd().split("\n").map((l) => l.replace(/^# ?/, "")), ...python[2].split("\n")];
  const lines = text.split("\n");
  if (lines[0]?.startsWith("#!")) lines.shift();
  const out = [];
  for (const l of lines) {
    if (!l.startsWith("//")) break;
    out.push(l.replace(/^\/\/ ?/, ""));
  }
  return out;
}

/** { group, what, usage } of a header: its first line is
 * `[<group>] <what it does>`; usage is its first usage line for `path`
 * (joined over lines ending in a backslash), "" where none. */
function entry(path, head) {
  const [, group = "", what = ""] = head[0]?.match(/^\[(.+?)\] (.+)$/) ?? [];
  const runner = path.endsWith(".py") ? "python" : "node";
  const at = head.findIndex((l) => l.includes(`${runner} ${path}`));
  let usage = "";
  for (let i = at; i >= 0 && i < head.length; i++) {
    usage += head[i].trim().replace(/\\$/, "");
    if (!head[i].trimEnd().endsWith("\\")) break;
  }
  return { group, what, usage: usage.slice(usage.indexOf(`${runner} `)) };
}

const words = process.argv.slice(2).map((w) => w.toLowerCase());
const groups = new Map(); // in the order first met below
const NONE = "NO GROUP: start the file's header with `// [<group>] <what it does>`";
for (const dir of ["pipeline", "tools"]) {
  for (const name of readdirSync(join(root, dir)).sort()) {
    if (!/\.(mjs|py)$/.test(name)) continue;
    const path = `${dir}/${name}`;
    const { group, what, usage } = entry(path, header(readFileSync(join(root, path), "utf8")));
    if (dir === "pipeline" && !usage) continue; // a module, not a command
    const lines = [path, ...(what ? [`  ${what}`] : []), ...(usage ? [`  ${usage}`] : [])];
    if (!words.every((w) => `${group}\n${lines.join("\n")}`.toLowerCase().includes(w))) continue;
    const key = group || NONE;
    groups.set(key, [...(groups.get(key) ?? []), lines.join("\n")]);
  }
}
const ORDER = ["Get a place's data", "Build the world", "Check a build", "Look at it", "Building looks", "Tests and the machine"];
const keys = [...ORDER.filter((g) => groups.has(g)), ...[...groups.keys()].filter((g) => !ORDER.includes(g))];
console.log(keys.map((g) => `${g}\n\n${groups.get(g).join("\n")}`).join("\n\n"));
