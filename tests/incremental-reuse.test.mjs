import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { audited, scopeKey } from "./bench/reuse-scope.mjs";

test("the rehearsal refuses undeclared solver and mesher dependencies", () => {
  for (const op of [() => readFileSync(import.meta.filename), () => readdirSync("."),
    () => existsSync("missing"), () => process.env.PATH, () => execFileSync(process.execPath, ["-v"])])
    assert.throws(() => audited(op), /Undeclared/);
  assert.throws(() => audited(() => { try { existsSync("missing"); } catch {} }), /Undeclared/);
  assert.equal(audited(() => 7), 7);
  assert.ok(existsSync(import.meta.filename));
});

test("scope includes local code, files, absence, toolchain, frame, selection and neighbours", () => {
  const base = { producer: { solver: "a" }, inputs: { frame: "x", neighbour: "one" }, flags: ["a","b"], platform: "a", node: "v1" };
  for (const edit of [{ producer:{solver:"b"} }, { inputs:{frame:"x"} }, { inputs:{frame:"y", neighbour:"one"} },
    { inputs:{...base.inputs, border:"new"} }, { inputs:{...base.inputs, neighbour:"two"} },
    { flags:["b","a"] }, { platform:"b" }, { node:"v2" }])
    assert.notEqual(scopeKey(base), scopeKey({...base, ...edit}));
});

test("real scope rejects dirty producers, frame edits and neighbouring additions or deletions", async () => {
  const { mkdirSync, mkdtempDisposableSync, writeFileSync, unlinkSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { scope } = await import("./bench/reuse-scope.mjs");
  using temp = mkdtempDisposableSync(join(tmpdir(),"scope-"));
  const root = temp.path;
  const input = join(root,"input");
  for (const name of ["pipeline","tools","tests/bench","assets/trees","assets/textures","node_modules","input/world/selections/world-test"])
    mkdirSync(join(root,name),{recursive:true});
  for (const name of ["package.json","package-lock.json","assets/materials.json","input/world/selections/world-test/frame.json","pipeline/source.mjs"])
    writeFileSync(join(root,name),"a");
  const key = (flags = ["--grade"]) => scope(flags,root,input);
  const baseline = key();
  assert.notEqual(key([]),baseline);
  for (const name of ["pipeline/source.mjs","input/world/selections/world-test/frame.json","node_modules/solver.js","input/neighbour"]) {
    const file = join(root,name);
    const present = existsSync(file);
    writeFileSync(file,"b");
    assert.notEqual(key(),baseline,name);
    if (present) writeFileSync(file,"a");
    else unlinkSync(file);
    assert.equal(key(),baseline);
  }
});
