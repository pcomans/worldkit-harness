import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempDisposableSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { commonSquare, squarePath, scanTree, coversSquare, writeLists, readGenerated, cellOfPlan, cellsTouched } from "../pipeline/lib/world-tree.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { lineLon, lineLat } from "../pipeline/lib/quad-grid.mjs";

test("authored ownership uses numerical ancestry across tile boundaries", () => {
  assert.equal(commonSquare(["16/2/10","16/3/11"]), "15/1/5");
  assert.equal(commonSquare(["16/65535/40000","16/65536/40000"]), "");
  assert.equal(squarePath("16/2/10"), "16/2/10");
  for (const id of ["84222222","16/2/010","17/1/1","../x"]) assert.throws(()=>squarePath(id));
  const covers = coversSquare(["16/2/10","16/3/11","16/2/100"],["16/2/10"]);
  assert.equal(covers("15/1/5"),false);
  assert.equal(covers("16/2/10"),true);
  const projection = createProjection({lon:lineLon(16,70001),lat:lineLat(16,40000)});
  assert.equal(cellOfPlan(projection,[0,0]),"16/70001/40000");
  assert.deepEqual([...cellsTouched(projection,{lines:[[[-1,1],[1,1]]]})].sort(),["16/70000/40000","16/70001/40000"]);
});

test("scan and summaries find siblings under separate x directories", () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(),"global-tree-"));
  const root = tmp.path;
  const cells = ["16/2/10","16/3/11"];
  const path = join(root,cells[1],"buildings/w123");
  mkdirSync(path,{recursive:true});
  writeFileSync(join(path,"building.json"),"{}");
  assert.equal(scanTree(root).buildings[0]?.code,cells[1]);
  writeLists(root,{cells,spots:[],pieces:[],photos:[],placeCells:cells});
  assert.ok(existsSync(join(root,"15/1/5/summary.json")));
  assert.ok(readGenerated(join(root,"summary.json")));
  assert.deepEqual(scanTree(root).problems,[]);
  mkdirSync(join(root,"8422/22/22"),{recursive:true});
  assert.match(scanTree(root).problems.join(" "),/8422/);
});

import { treeFailures, loadWorldTree, FRAME_FORMAT, spotFolderOf } from "../pipeline/lib/world-tree.mjs";
test("overlapping selections share geographic records while regenerating lists independently", () => {
  using tmp = mkdtempDisposableSync(join(tmpdir(),"overlap-"));
  const root = tmp.path, cell="16/70001/40000";
  const spot = join(root,spotFolderOf(cell,"test:w1"));
  mkdirSync(spot,{recursive:true});
  writeFileSync(join(spot,"notes.md"),"survey");
  function load(placeId,lon) {
    const origin = {lon,lat:20};
    const dir = join(root,"selections",placeId);
    mkdirSync(dir,{recursive:true});
    writeFileSync(join(dir,"frame.json"),JSON.stringify({format:FRAME_FORMAT,version:1,place:placeId,origin}));
    return loadWorldTree(root,{placeId,origin,placeCells:[cell]});
  }
  const a=load("west",12), b=load("east",12.001);
  assert.equal(a.spotFolders.get("test:w1").dir,b.spotFolders.get("test:w1").dir);
  assert.notEqual(a.selection,b.selection);
  const write = (tree,cells) => writeLists(tree.selection,{cells,spots:[],pieces:[],photos:[],placeCells:cells});
  write(a,[cell]); write(b,[cell]); write(b,["16/70002/40000"]);
  assert.ok(existsSync(join(a.selection,cell,"open.json")));
  assert.ok(!existsSync(join(b.selection,cell,"open.json")));
  assert.ok(!existsSync(join(b.selection,"15/35000/20000/summary.json")));
  assert.throws(()=>loadWorldTree(root,{placeId:"../west",origin:{lon:12,lat:20},placeCells:[cell]}));
});

test("exact dyadic boundary does not drift west when converted for storage",()=>{
  const projection=createProjection({lon:lineLon(16,70017),lat:1});
  assert.equal(cellOfPlan(projection,[0,0]),"16/70017/33132");
});
test("a shared ancestor only contributes records touching this selection",()=>{
  using tmp=mkdtempDisposableSync(join(tmpdir(),"scope-"));
  const selection=join(tmp.path,"selections","north");
  mkdirSync(selection,{recursive:true});
  const origin={lon:0,lat:0};
  writeFileSync(join(selection,"frame.json"),JSON.stringify({format:FRAME_FORMAT,version:1,place:"north",origin}));
  const dir=join(tmp.path,"spots","test.w1");
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,"notes.md"),"observed");
  writeFileSync(join(dir,"coverage.json"),JSON.stringify(["16/65535/40000","16/65536/40000"]));
  const read=cell=>loadWorldTree(tmp.path,{origin,placeId:"north",placeCells:[cell]});
  assert.equal(read("16/65535/40001").spotFolders.size,0);
  const tree=read("16/65536/40000");
  assert.equal(tree.spotFolders.size,1);
  const partial=treeFailures(tree,{spots:[],pieces:[],graded:true,covers:coversSquare(["16/65536/40000"],["16/65536/40000"])});
  assert.equal(partial.failures.length,0);
  assert.equal(partial.notChecked.length,1);
});

test("migration copies complete record folders once and refuses ambiguous ownership", async()=>{
  const {fileRecord}=await import("../tools/migrate-world.mjs");
  using tmp=mkdtempDisposableSync(join(tmpdir(),"migrate-"));
  const input=join(tmp.path,"old"), output=join(tmp.path,"new");
  mkdirSync(input);
  writeFileSync(join(input,"building.json"),"{}");
  const cells=["16/2/10","16/3/10"];
  fileRecord(input,output,"buildings","w42",cells);
  assert.ok(existsSync(join(output,"15/1/5/buildings/w42/coverage.json")));
  assert.throws(()=>fileRecord(input,output,"buildings","w42",cells),/Duplicate/);
  assert.throws(()=>fileRecord(input,output,"buildings","w99",[]));
});

test("stations follow their map segment across selection origins and changed lines still fail", async () => {
  const { stationFrame } = await import("../pipeline/lib/station-frame.mjs");
  const source = createProjection({lon:10,lat:60});
  const target = createProjection({lon:10.01,lat:60.2});
  const line = [[0,0],[100,0],[100,50]];
  const mapped = line.map(p=>target.toPlan(source.toLonLat(p)));
  const frame = stationFrame(source.origin,target.origin,mapped);
  const { lineDigest } = await import("../pipeline/lib/decks.mjs");
  assert.equal(lineDigest(frame.original),lineDigest(line));
  assert.notEqual(lineDigest(frame.original),lineDigest([[0,0],[101,0],[100,50]]));
  assert.ok(Math.abs(frame.distance(125) - (mapped[1][0]-mapped[0][0]+(mapped[2][1]-mapped[1][1])/2))<1e-7);
  assert.ok(frame.distance(151)>frame.distance(150));
});

test("legacy migration preserves a wall approval and notes across the grid boundary", async () => {
  const {cpSync,readFileSync,renameSync,rmSync} = await import("node:fs");
  const {writeWorldPlace,SHARED,EAST_CELL,WEST_CELL} = await import("./fixtures/world-place.mjs");
  const {migrate} = await import("../tools/migrate-world.mjs");
  using tmp = mkdtempDisposableSync(join(tmpdir(),"old-wall-"));
  const {root,place} = writeWorldPlace(tmp.path);
  const original = join(tmp.path,"original"), output = join(tmp.path,"global");
  renameSync(root,original);
  mkdirSync(root);
  cpSync(join(original,"selections","world-test","frame.json"),join(root,"frame.json"));
  const legacy = join(root,"2222","22","22","spots");
  for (const [owner,name] of [[SHARED,"retaining_wall.w3"],[EAST_CELL,"retaining_wall.w4"]])
    cpSync(join(original,owner,"spots",name),join(legacy,name),{recursive:true});
  rmSync(join(legacy,"retaining_wall.w3","coverage.json"));
  assert.equal(migrate(place,output),2);
  const wall = join(output,SHARED,"spots","retaining_wall.w3");
  assert.deepEqual(JSON.parse(readFileSync(join(wall,"coverage.json"))).sort(),[WEST_CELL,EAST_CELL].sort());
  assert.deepEqual(readFileSync(join(wall,"decision.json")),readFileSync(join(legacy,"retaining_wall.w3","decision.json")));
  assert.ok(existsSync(join(output,EAST_CELL,"spots","retaining_wall.w4","notes.md")));
  // A second way joins the west end of w3. The original report is
  // required to tell which ways the survey grouped as a single wall.
  const map = join(tmp.path,"place.osm");
  const xml = readFileSync(map,"utf8");
  const west = xml.match(/<way id="3">\s*<nd ref="(\d+)"/u)[1];
  const other = xml.match(/<way id="6">\s*<nd ref="(\d+)"/u)[1];
  const way = `<way id="700"><nd ref="${other}"/><nd ref="${west}"/><tag k="barrier" v="retaining_wall"/></way>`;
  writeFileSync(map,xml.replace("</osm>",way+"</osm>"));
  const ambiguous = join(tmp.path,"ambiguous");
  assert.throws(() => migrate(place,ambiguous), /joined wall.*report/);
  assert.equal(existsSync(ambiguous),false);
});
