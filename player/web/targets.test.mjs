import assert from "node:assert/strict";
import test from "node:test";
import { reuseTargets } from "./targets.js";

const color = { label: "main_texture_a", format: "rgba16float", size: { width: 2048, height: 2048 }, usage: 21 };
function gpu() {
  const device = {
    lost: new Promise(() => {}),
    createTexture(d) {
      return { ...d.size, format: d.format, freed: 0, destroy() { this.freed++; } };
    },
  };
  reuseTargets(device);
  return device;
}

test("reuse only released camera targets, with identical descriptors on the same device", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const a = gpu(), b = gpu();
  const first = a.createTexture(color);
  assert.notEqual(a.createTexture(color), first);
  first.destroy();
  assert.notEqual(b.createTexture(color), first);
  assert.notEqual(a.createTexture({ ...color, usage: 17 }), first);
  assert.equal(a.createTexture(structuredClone(color)), first);
  t.mock.timers.tick(20000);
  assert.equal(first.freed, 0);
  first.destroy();
  t.mock.timers.tick(20000);
  assert.equal(first.freed, 1);
  assert.notEqual(a.createTexture(color), first);
});

test("bound idle bytes and release other textures immediately", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const device = gpu();
  const targets = Array.from({ length: 4 }, () => device.createTexture(color));
  for (const texture of targets) texture.destroy();
  // Four 32 MiB images exceed the cache. The oldest must go.
  assert.deepEqual(targets.map((a) => a.freed), [1, 0, 0, 0]);
  for (const change of [{ label: "shadow" }, { sampleCount: 4 }, { mipLevelCount: 2 },
    { format: "rgba32float" }, { size: { width: 4096, height: 4096 } }]) {
    const texture = device.createTexture({ ...color, ...change });
    texture.destroy();
    assert.equal(texture.freed, 1);
  }
  t.mock.timers.tick(20000);
  assert.ok(targets.every((a) => a.freed === 1));
});
