// Buildings taken out of a finished tile (pipeline/lib/replace-building.mjs).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { readTile } from "../pipeline/lib/glb-read.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { tileAt } from "../pipeline/lib/quad-grid.mjs";
import { replaceBuilding } from "../pipeline/lib/replace-building.mjs";
import { LANDMARK } from "../pipeline/lib/structure-models.mjs";
import { tileStage } from "../pipeline/lib/tile-meshes.mjs";
import { tileGlb, tileLinesMm } from "../pipeline/lib/tiles3d-write.mjs";

const MATERIALS = JSON.parse(readFileSync(new URL("../assets/materials.json", import.meta.url), "utf8")).materials;
const projection = createProjection({ lon: 20.0005, lat: 12.0005 });

test("a coarse tile's box is taken out by its outline, and refused if its neighbour's shares its corners", () => {
  const L = 16, tile = { L, ...tileAt(L, ...projection.toLonLat([0, 0])) };
  const rectMm = tileLinesMm(L, tile.x, tile.y, projection).map(Math.round), options = { projection, materials: MATERIALS };
  const [ox, oy] = [(rectMm[0] + rectMm[2]) / 2000, (rectMm[1] + rectMm[3]) / 2000];
  const lot = (x0, x1) => [[[[ox + x0, oy], [ox + x1, oy], [ox + x1, oy + 20], [ox + x0, oy + 20]]]];
  const drawn = (...lots) => tileGlb(tileStage({ palette: [], vertices: [], triangles: [], barriers: [], decks: [], pieces: [], objects: [],
    buildings: lots.map((footprint) => ({ footprint, base_elevation_m: 3, height_m: 9 })) }, { level: 2, rect: rectMm, skirt_m: 1, name: "made-up" }), { ...tile, rectMm, ...options });
  const boxes = (bytes) => readTile(bytes, tile).meshes().filter((m) => m.kind === "buildings").flatMap((m) => m.primitives).reduce((sum, p) => sum + p.indices.length / 3, 0);
  const building = { key: "w1", footprint: lot(0, 10), others: [], lamps: [], near: null, stood: null,
    object: { kind_index: LANDMARK.index, variant_index: 0, model_index: 0, flags: 0, heading: 0, scale: 1, position: [ox + 5, 3, -(oy + 10)] } };
  const put = (...lots) => boxes(replaceBuilding(drawn(...lots), tile, building, options));
  assert.equal(put(lot(0, 10), lot(13, 23)), boxes(drawn(lot(13, 23))));
  assert.throws(() => put(lot(0, 10), lot(10, 20)), /w1 is drawn as one with what stands beside it/);
  // One beside it that touches along a wall, where the building itself is too small to be drawn.
  assert.equal(put(lot(10, 20)), boxes(drawn(lot(10, 20))));
});

import { pieceMesh } from "../pipeline/lib/pieces.mjs";

test("a piece is replaced only when all old triangles match exactly once", () => {
  const L = 18, tile = { L, ...tileAt(L, ...projection.toLonLat([0, 0])) };
  const rectMm = tileLinesMm(L, tile.x, tile.y, projection).map(Math.round), options = { projection, materials: MATERIALS };
  const [x, z] = [(rectMm[0] + rectMm[2]) / 2000, -(rectMm[1] + rectMm[3]) / 2000];
  const box = (a, top) => pieceMesh({ solids: [{ colour: "#908880", prism: {
    ring: [[a,z],[a+3,z],[a+3,z+4],[a,z+4]], bottom: 1, top,
  } }] });
  const old = box(x, 8), other = box(x + 6, 8);
  const put = (...pieces) => {
    const stage = tileStage({ palette: [], vertices: [], triangles: [], barriers: [], decks: [], pieces, buildings: [], objects: [] },
      { level: 0, rect: rectMm, skirt_m: 1, name: "test" });
    const bytes = tileGlb(stage, { ...tile, rectMm, ...options });
    return readTile(replaceBuilding(bytes, tile, { key: "gate", oldPiece: old, near: box(x, 10),
      object: { kind_index: LANDMARK.index, variant_index: 0, model_index: 0, flags: 0, heading: 0, scale: 1, position: [x,1,z] } }, options), tile);
  };
  const made = put(old, other);
  assert.equal(made.meshes().find(m => m.kind === "pieces").triangles.length, 12);
  assert.equal(made.collision().filter(c => c.unseen).length, 1);
  assert.throws(() => put(box(x, 7), other), /gate.*needs a build/);
  assert.throws(() => put(old, old), /gate.*needs a build/);
});

test("only the missing bar paths can be removed, leaving the roadway and other paths alone", async () => {
  const { removedBars } = await import("../pipeline/lib/replace-building.mjs");
  const p = [[2,0,1],[2,0,3]], q = [[5,0,1],[5,0,3]];
  const part = { id: "legs", kind: "bar", paths: [p,q] };
  const before = { roadways: [{ width_m: 10 }], parts: [part] };
  const now = { ...before, parts: [{ ...part, paths: [p] }] };
  assert.deepEqual(removedBars(before, now), [{part, path:q}]);
  for (const change of [{ roadways: [] }, { parts: [{ ...part, paths: [p,p] }] }, { parts: [{ ...part, colour: "#000000" }] }])
    assert.equal(removedBars(before, { ...now, ...change }), null);
});

test("a bar split across two tiles needs every painted face on both sides", async () => {
  const { createPlanLattice } = await import("../pipeline/lib/quad-grid.mjs");
  const { removeBridgeBars } = await import("../pipeline/lib/replace-building.mjs");
  const { memberMesh } = await import("../pipeline/lib/bridge-members.mjs");
  const { clipSolidToRect, lineDigest } = await import("../pipeline/lib/decks.mjs");
  const lattice = createPlanLattice(projection), L = 18, cell = lattice.at(L,[0,0]);
  const [left, bottom] = lattice.rect(L,cell.x,cell.y), x = left/1000, y = bottom/1000+30;
  const line = [[x-10,y],[x+10,y]], lines = new Map([["w1",line]]);
  const part = { kind:"bar", id:"leg", way:"w1", size_m:[4,2], colour:"#808080", through_level:0 };
  const road = { ways:[{ key:"w1",line_digest:lineDigest(line) }], width_m:10, u_m:0 };
  const bar = { part, path:[[10,0,"water"],[10,0,1]], road };
  const run = (wrong) => {
    let written = 0;
    removeBridgeBars([bar],{ projection, water:1, lines, read(tile) {
      const rectMm = lattice.rect(L,tile.x,tile.y);
      const draw = (at,colour) => clipSolidToRect(memberMesh(part,[[x,0,-at],[x,12,-at]],colour,[0,0,-1]),rectMm);
      const pieces = [draw(y,[wrong && tile.x === cell.x ? 127 : 128,128,128]),draw(y+6,[128,128,128])];
      const stage = tileStage({ palette:[],vertices:[],triangles:[],barriers:[],decks:[],pieces,buildings:[],objects:[] },
        { level:0,rect:rectMm,skirt_m:1,name:"span" });
      return tileGlb(stage,{ ...tile,rectMm,projection,materials:MATERIALS });
    }, write(tile,bytes) {
      const mesh = readTile(bytes,tile).meshes().find(m => m.kind === "pieces");
      assert.equal(mesh.triangles.length,14);
      written++;
    } });
    return written;
  };
  assert.equal(run(false),2);
  assert.throws(() => run(true),/leg.*needs a build/);
});
