import test from "node:test";
import assert from "node:assert/strict";
import { Group, Mesh, MeshStandardMaterial, Scene } from "three/webgpu";
import { disposeTile, tileShadow } from "./tile-resources.js";

test("evicting a tile releases each render object while its material is still shared", () => {
  const scene = new Scene();
  const shared = new MeshStandardMaterial();
  const tile = new Group();
  const neighbor = new Mesh(undefined, shared);
  scene.add(tile, neighbor);
  tile.add(new Mesh(undefined, shared), new Mesh(undefined, shared));
  const shadow = tileShadow({ position: new Float32Array(9), index: Uint16Array.of(0, 1, 2) });
  tile.add(shadow);
  const disposed = new Set();
  let users = 3;
  for (const mesh of [...tile.children, neighbor]) {
    for (const resource of [mesh, mesh.geometry, mesh.material]) {
      resource.addEventListener("dispose", () => disposed.add(resource));
    }
  }
  disposeTile(scene, tile, (material) => {
    assert.equal(material, shared);
    if (--users === 0) material.dispose();
  });
  assert.equal(tile.parent, null);
  assert.equal(users, 1);
  assert.equal(disposed.size, 6);
  for (const mesh of tile.children) assert.ok(disposed.has(mesh) && disposed.has(mesh.geometry));
});
