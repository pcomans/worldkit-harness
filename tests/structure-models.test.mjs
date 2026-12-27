import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { placeFiles } from "../tools/lib/place-files.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { placeStructures, validateVariant } from "../pipeline/lib/structure-models.mjs";
import { objectLibrary } from "../pipeline/lib/object-models.mjs";
import { tileStage } from "../pipeline/lib/tile-meshes.mjs";

const roof = { source_key: "w1", tags: { building: "yes" }, area: [[[[0,0],[8,0],[8,9],[0,9]]]] };
const config = { family: "forecourt", width: 8, depth: 9 };
const variants = [{ name: "test", config }];
const members = [{ id: "w1", variant: "test", heading_deg: 180, evidence: "survey" }];
test("a reviewed roof takes the place of just its massing, facing the selected street", () => {
  const { features, placements } = placeStructures([roof, {source_key:"w2"}], members, variants);
  assert.deepEqual(features, [{source_key:"w2"}]);
  assert.deepEqual(placements[0].at, [4,4.5]);
  assert.equal(placements[0].heading_deg, 180);
  assert.throws(() => placeStructures([], members, variants), /w1/);
  assert.throws(() => placeStructures([roof], [...members,...members], variants), /w1/);
  assert.throws(() => placeStructures([roof], members, []), /test/);
  assert.throws(() => placeStructures([roof], members, [{name:"test",config:{...config,width:13}}]), /fit/);
});
test("a structure needs ordered, verifiable levels and real collision boxes", () => {
  const v = { name:"test", config, lods:[10,25,50,100].map((until_m,i)=>({
    until_m,file:"test-"+i+".glb",sha256:"a".repeat(64),bytes:256,triangles:100-i
  })), colliders:[{shape:"box",centre_m:[0,1,0],size_m:[1,2,1]}] };
  validateVariant(v);
  assert.throws(() => validateVariant({...v,colliders:[]}), /collision/);
  assert.throws(() => validateVariant({...v,lods:v.lods.toReversed()}), /level/);
  assert.throws(() => validateVariant({...v,lods:[{...v.lods[0],file:"../test.glb"}]}), /level/);
});

test("a landmark model needs its bounds, and leaves collision to its building file", () => {
  const v = { name:"tower", config:{ family:"landmark" }, bounds_m:[[0,-3,-30],[40,200,0]], colliders:[], lods:[40,200,700,20000].map((until_m,i)=>({
    until_m,file:"tower-"+i+".glb",sha256:"a".repeat(64),bytes:256,triangles:100-i
  })) };
  validateVariant(v);
  assert.throws(() => validateVariant({...v,bounds_m:undefined}), /bounds/);
  assert.throws(() => validateVariant({...v,colliders:[{shape:"box",centre_m:[0,1,0],size_m:[1,2,1]}]}), /collision/);
  assert.throws(() => placeStructures([roof], [{...members[0],variant:"tower"}], [v]), /variant/);
});

test("a structure keeps its own model wherever a landmark stands in the catalogue", () => {
  const level = (name) => [40,200,700,20000].map((until_m,i) => ({ until_m, file:name+"-"+i+".glb", sha256:"a".repeat(64), bytes:256, triangles:100-i }));
  const tower = { name:"tower", config:{ family:"landmark" }, bounds_m:[[0,-3,-30],[40,200,0]], colliders:[], lods:level("tower") };
  const canopy = { name:"test", config, colliders:[{shape:"box",centre_m:[0,1,0],size_m:[1,2,1]}], lods:level("test") };
  for (const catalogue of [[tower,canopy],[canopy,tower]]) {
    const { placements: [placed] } = placeStructures([roof], members, catalogue);
    const kind = objectLibrary({ get: () => [] }, catalogue).kinds.find((k) => k.index === placed.kind_index);
    assert.equal(kind.variants[placed.variant_index]?.name, "test");
  }
});

test("a landmark is one object in its building's tile at every level, solid at the finest and drawn by its model only", () => {
  const box = { source_key:"w1", unseen:true, positions:[[2,0,-2],[6,0,-2],[6,9,-2],[2,9,-2]], groups:[{ colour:[9,9,9], triangles:[[0,1,2],[0,2,3]] }] };
  const object = { kind_index:20, variant_index:0, model_index:0, flags:0, heading:16384, scale:1, position:[2,1.5,-2] };
  for (const level of [0,1,2,3,4]) {
    const own = tileStage({ palette:[], vertices:[], triangles:[], buildings:[], barriers:[], decks:[], pieces: level ? [] : [box], objects:[object] },
      { level, rect:[0,0,100000,100000], skirt_m:1, name:"own" });
    assert.equal(own.parts.length, 0);
    assert.deepEqual(own.objects[0].at, object.position);
    assert.equal(own.collision?.unseen?.length, level ? undefined : 1);
  }
});

test("a shelter replaces its own seat and keeps the stop, never a nearby bench outside the glass", () => {
  const shelter = { source_key: "w1", tags: { amenity: "shelter" }, area: [[[[0,0],[4,0],[4,1.2],[0,1.2],[0,0]]]] };
  const models = [{ name: "test", config: { family: "shelter", length: 4, depth: 1.2 } }];
  const seat = { source_key: "n1", point: [2,0.8], tags: { amenity: "bench" } };
  const stop = { source_key: "n2", point: [2,0], tags: { highway: "bus_stop" } };
  const selection = [{ ...members[0], bench: "n1" }];
  assert.deepEqual(placeStructures([shelter,seat,stop], selection, models).features, [stop]);
  assert.throws(() => placeStructures([shelter,{ ...seat, point: [2,1.7] }], selection, models), /bench/);
});

test("a matching bounding box cannot turn a triangular building into a rectangular canopy", () => {
  const triangle = { ...roof, area: [[[[0,0],[8,0],[8,9],[0,0]]]] };
  assert.throws(() => placeStructures([triangle], members, variants), /fit/);
});

test("switching designs reuses land, changing the reserved map outline invalidates it", () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(), "structure-"));
  const git = (...args) => execFileSync("git", args, { cwd: tmp.path });
  git("init", "--quiet");
  mkdirSync(join(tmp.path, "place"));
  const keys = (id, variant) => {
    writeFileSync(join(tmp.path, "place/place.json"), JSON.stringify({ structures: [{ id, variant }] }));
    git("add", "place/place.json");
    return placeFiles(tmp.path, git("write-tree").toString().trim(), "place");
  };
  const a = keys("w1", "a"), b = keys("w1", "b"), c = keys("w2", "b");
  assert.equal(a.shared, b.shared);
  assert.notEqual(a.look, b.look);
  assert.notEqual(b.shared, c.shared);
});

test("forecourt paving follows the selected canopy frame, and must cover its anchor", () => {
  const paving = { polygon: [[-5,-6],[5,-6],[5,6],[-5,6]], evidence: "survey" };
  const member = { ...members[0], heading_deg: 0, paving };
  const result = placeStructures([roof], [member], variants);
  assert.deepEqual(result.placements[0].pad.shape, [[[[-1,-1.5],[9,-1.5],[9,10.5],[-1,10.5]]]]);
  const outside = { ...paving, polygon: [[7,7],[9,7],[9,9],[7,9]] };
  assert.throws(() => placeStructures([roof], [{ ...member, paving: outside }], variants), /paving/);
});
