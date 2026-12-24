// The road gate's triangles, packed (triangle-store.mjs).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { TriangleStore } from "../pipeline/lib/triangle-store.mjs";

test("a store gives its triangles back as pushed", () => {
  const given = [];
  for (let k = 0; k < 70000; k += 1) {
    const [x, y] = [(k % 700) * 0.7 - 250.123, Math.floor(k / 700) * 1.3 - 60.457];
    given.push({ key: k % 3 ? "grass" : "road:vehicle", corners: [[x, y, k / 7], [x + 2.9, y + 0.1, 1], [x, y + 3.1, -2]] });
  }
  const store = new TriangleStore();
  for (const triangle of given) store.push(triangle);
  assert.equal(store.length, given.length);
  assert.deepEqual(given.map((_, k) => store.at(k)), given);
});

test("two million triangles are held in a small heap", () => {
  const program = `
    import { TriangleStore } from ${JSON.stringify(new URL("../pipeline/lib/triangle-store.mjs", import.meta.url).href)};
    const store = process.argv[1] === "packed" ? new TriangleStore() : [];
    for (let k = 0; k < 2e6; k += 1) store.push({ key: "grass", corners: [[k + 0.1, 0.5, 1.5], [k + 0.2, 1.5, 2.5], [k + 0.3, 2.5, 3.5]] });
    console.log(store.length, store.at(-1 + 2e6).corners[2][0]);`;
  const run = (how) => spawnSync(process.execPath, ["--max-old-space-size=128", "--input-type=module", "-e", program, how], { encoding: "utf8", maxBuffer: 2 ** 26 });
  const packed = run("packed");
  assert.equal(packed.status, 0, packed.stderr.slice(0, 2000));
  assert.equal(packed.stdout.trim(), "2000000 1999999.3");
  assert.notEqual(run("as objects").status, 0, "objects fit the same heap: the test shows nothing");
});
