import test from "node:test";
import assert from "node:assert/strict";
import * as T from "three/webgpu";
import { lighting } from "./surfaces.js";

test("streaming point and spot fixtures preserves the shader key and selects the nearest twelve", () => {
  const scene = new T.Scene();
  const renderer = { lighting: new T.Lighting() };
  const update = lighting(scene, renderer);
  const group = new T.Group();
  const camera = new T.PerspectiveCamera();
  const sun = new T.DirectionalLight();
  sun.castShadow = true;
  scene.add(sun);
  const node = renderer.lighting.getNode(scene);
  const keys = new Set();
  for (const spots of [null, 0, 12, 5, 1, null]) {
    group.userData.lights = Array.from({ length: spots === null ? 0 : 14 }, (_, i) => ({
      local: [i + 1, 1, 0],
      energy: 2,
      range_m: 20,
      rgb: [255, 255, 255],
      cone_deg: i < spots ? 30 : undefined,
    }));
    update([group], camera);
    const lights = scene.children.filter((l) => l.isLight);
    node.setLights(lights);
    keys.add(node.customCacheKey());
    const active = lights.filter((l) => l !== sun && l.intensity > 0);
    assert.equal(active.length, spots === null ? 0 : 12);
    assert.equal(active.filter((l) => l.isSpotLight).length, spots ?? 0);
    assert.ok(active.every((l) => l.position.x <= 12));
    assert.ok(node.getBuiltinLights().includes(sun));
  }
  assert.equal(keys.size, 1);
});
