import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { placeFiles } from "../tools/lib/place-files.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { recordBuildings } from "../pipeline/steps/record-buildings.mjs";
import { placeStructures, supportShelters, validateVariant } from "../pipeline/lib/structure-models.mjs";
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
  validateVariant({...v,name:"12-made-up-street",lods:v.lods.map((m,i)=>({...m,file:"12-made-up-street-"+i+".glb"}))});
  assert.throws(() => validateVariant({...v,name:"-tower"}), /Invalid structure/);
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

test("reviewed docks and parklets reserve only the matching amenity and leave the curb alone", () => {
  const rental = { amenity: "bicycle_rental", bicycle_rental: "docking_station" };
  const curb = { source_key: "w3", tags: { barrier: "kerb" } };
  for (const [family, tags] of [["dock", rental], ["parklet", { leisure: "parklet" }]]) {
    const models = [{ name: "test", config: { ...config, family } }];
    const site = { ...roof, tags };
    assert.deepEqual(placeStructures([site, curb], members, models).features, [curb]);
    assert.deepEqual(placeStructures([site], [], models).features, [site]);
    for (const wrong of [roof, { ...site, tags: { amenity: "bicycle_rental" } }])
      assert.throws(() => placeStructures([wrong], members, models), /outline/);
    const paving = { polygon: [[-1,-1],[1,-1],[1,1],[-1,1]], evidence: "review" };
    assert.throws(() => placeStructures([site], [{ ...members[0], paving }], models), /paving/);
  }
});

test("bleachers and play equipment need their own reviewed outlines", () => {
  for (const [family, tags, wrong] of [
    ["bleachers", { leisure: "bleachers" }, { leisure: "pitch" }],
    ["play", { playground: "structure" }, { leisure: "playground" }]
  ]) {
    const models = [{ name: "test", config: { ...config, family } }];
    const site = { ...roof, tags };
    assert.equal(placeStructures([site], members, models).placements[0].id, "w1");
    assert.throws(() => placeStructures([{ ...roof, tags: wrong }], members, models), /outline/);
    assert.throws(() => placeStructures([{ ...site, area: null }], members, models), /outline/);
  }
});

test("the raised boarding surface retains the platform, stop and mapped railing", () => {
  const platform = { ...roof, tags: { highway: "platform", bus: "yes" } };
  const rail = { source_key: "w2", tags: { barrier: "fence" } };
  const stop = { source_key: "n1", point: [0,1], tags: { highway: "bus_stop" } };
  const source = [platform, rail, stop];
  const models = [{ name: "test", config: { ...config, family: "island" } }];
  const { features, placements } = placeStructures(source, members, models);
  assert.deepEqual(features, source);
  assert.deepEqual(placements[0].at, [4,4.5]);
  assert.throws(() => placeStructures([roof], members, models), /outline/);
  assert.throws(() => placeStructures(source, [...members,...members], models), /duplicate/);
});

test("shelters stand on a sloping island at each distance, even across tile boundaries", () => {
  const models = [
    { config: { family: "landmark" } },
    { config: { family: "island", width: 30, depth: 3, height: 0.2, grade: 0.01, ramp: 3 } },
    { config: { family: "shelter", length: 4, depth: 1.5 } },
  ];
  const deck = { id:"w1", variant_index:0, at:[0,0], heading_deg:90 };
  const stop = { id:"w2", variant_index:1, at:[0,-5], heading_deg:90 };
  const other = { ...stop, id:"w3", at:[4,-5] };
  const heights = new Map([["w1",[["a",5],["b",6]]],["w2",[["c",4.95],["d",6.1]]],["w3",[["e",4.9],["f",5.9]]]]);
  supportShelters([stop, deck, other], models, heights);
  assert.deepEqual(heights.get("w2"), [["c",5.25],["d",6.25]]);
  assert.equal(stop.evidence.height, "boarding island w1");
  assert.deepEqual(heights.get("w3"), [["e",4.9],["f",5.9]]);
  assert.throws(() => supportShelters([deck, {...stop, at:[0,11]}], models, heights), /ramp/);
});

test("a shelter cannot choose silently between two overlapping boarding islands", () => {
  const models = [
    { config: { family: "island", width: 26, depth: 3.4, height: 0.2, ramp: 3 } },
    { config: { family: "shelter", length: 5, depth: 1.4 } },
  ];
  const a = { id:"w1", at:[0,0], heading_deg:0, variant_index:0 };
  const b = { ...a, id:"w2", at:[0,0.5] };
  const stop = { ...a, id:"w3", variant_index:1 };
  const heights = new Map([a,b,stop].map(o => [o.id, [["a",1]]]));
  assert.throws(() => supportShelters([a,b,stop], models, heights), /w3.*multiple/);
});

test("a reviewed trolley span follows its road and leaves its entire carriageway in the map", () => {
  const tags = { highway: "tertiary", trolley_wire: "yes", width: "12" };
  const street = { source_key: "w1", tags, line: [[0,0], [0,9], [0,36]] };
  const selection = [{ ...members[0], heading_deg: 270 }];
  const span = { name: "test", config: { family: "trolley", width:36, depth:14 } };
  const place = (feature, model = span) => placeStructures([feature], selection, [model]);
  const one = place(street);
  assert.deepEqual(one.features, [street]);
  assert.ok(Math.hypot(one.placements[0].at[0], one.placements[0].at[1] - 18) < 1e-6);
  assert.throws(() => place({ ...street, tags:{ ...tags, trolley_wire:"no" } }), /span/);
  assert.throws(() => place({ ...street, line:[[0,0],[2,8],[0,36]] }), /straight/);
  assert.throws(() => place({ ...street, tags:{ ...tags, width:"14" } }), /support/);
  // The mast axis clears the road but the foot on the inside of the bend does not.
  assert.throws(() => place({ ...street, line:[[0,0],[0.18,9],[0,36]], tags:{ ...tags, width:"13.2" } }), /support/);
  assert.throws(() => place({ ...street, line:[[0,0],[0,32]] }), /fit/);
  assert.throws(() => placeStructures([street], members, [span]), /straight|fit/);
});

test("a reviewed open deck replaces only a matching mapped parking building", () => {
  const tags = { building:"parking", parking:"multi-storey", "building:levels":"4" };
  const model = { name:"test", config:{ ...config, family:"garage", levels:4 } };
  const fit = (tags) => placeStructures([{ ...roof, tags }], members, [model]);
  // Ground and façade checks still need the measured footprint.
  assert.equal(fit(tags).features.length, 1);
  assert.throws(() => fit({ ...tags, parking:"underground" }), /outline/);
  assert.throws(() => fit({ ...tags, "building:levels":"3" }), /storeys/);
  assert.throws(() => fit({ ...tags, building:"office" }), /outline/);
});

test("a reviewed deck leaves its ground checks intact and cannot hide an authored building", () => {
  const feature = { ...roof, tags:{ building:"parking", parking:"multi-storey" } };
  const footprint = feature.area;
  const building = { feature, footprint, drawn:footprint };
  const shapes = { boxOf:new Map([["w1",{base_elevation_m:1,height_m:10}]]),
    bandsOf:new Map(), lookBandsOf:new Map(), raisedOf:new Map(), openingsOf:new Map(), roofOf:()=>null };
  const draw = (structures, files = { fileBuildings:new Map() }) => recordBuildings({
    site:{ piers:{decks:[]} }, layers:{buildings:[building]},
    decks:{ ownerAt:()=>({ name:"quarter" }) }, files, shapes:{ ...shapes, modeled:new Set(structures.map((s) => s.id)) } });
  assert.equal(draw([]).size, 1);
  assert.equal(draw(members, null).size, 1);
  assert.equal(draw(members).size, 0);
  assert.throws(() => draw(members, { fileBuildings:new Map([["w1",{}]]) }), /w1.*building file/);
});

test("a sculpture fits only its reviewed artwork outline", () => {
  const art = { ...roof, tags: { tourism: "artwork", artwork_type: "sculpture" } };
  const models = [{ name: "test", config: { ...config, family: "sculpture" } }];
  assert.deepEqual(placeStructures([art], members, models).placements[0].at, [4, 4.5]);
  for (const tags of [{ tourism: "artwork" }, { artwork_type: "sculpture" }, roof.tags])
    assert.throws(() => placeStructures([{ ...art, tags }], members, models), /outline/);
  assert.throws(() => placeStructures([art], [{ ...members[0], heading_deg: 90 }], models), /fit/);
});
