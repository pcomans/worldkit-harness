// [Build the world] Refile a place's authored folders in a fresh global tree.
//   node tools/migrate-world.mjs <place.json> <fresh-tree>
import { cpSync, existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { commonSquare, indexOf } from "../pipeline/lib/quad-grid.mjs";
import { cellsTouched, FRAME_FORMAT, loadWorldTree, spotIdOf } from "../pipeline/lib/world-tree.mjs";
import { selectionFrame } from "../pipeline/lib/measurement-root.mjs";
import { inventory, member, verify } from "../pipeline/lib/file-inventory.mjs";
import { placeBuildings } from "../pipeline/lib/derive-heights.mjs";
import { buildInputs } from "../pipeline/lib/shared-cache.mjs";
import { validatePlace } from "../pipeline/lib/place.mjs";
import { readOsmFeatures } from "../pipeline/lib/osm.mjs";
import { createProjection } from "../pipeline/lib/projection.mjs";
import { placeLand } from "../pipeline/lib/piers.mjs";
import { readAsDrawn } from "../pipeline/lib/passages.mjs";
import { findStructures } from "../pipeline/lib/structures.mjs";
import { classify } from "../pipeline/lib/classify.mjs";
import { wallGroups } from "../pipeline/lib/wall-steps.mjs";
import { structureSpots } from "../pipeline/lib/unsolved.mjs";
import { pointAt } from "../pipeline/lib/decks.mjs";
import { readPiece } from "../pipeline/lib/pieces.mjs";

const read = path => JSON.parse(readFileSync(path));
const write = (path,data) => writeFileSync(path,JSON.stringify(data,null,2)+"\n",{flag:"wx"});
const kinds = ["buildings","spots","decks","structures","pieces"];

export function fileRecord(source,root,kind,id,cells,origin) {
  for (const cell of cells) indexOf(cell);
  const owner = commonSquare(cells);
  const target = member(root,[owner,kind,id].filter(Boolean).join("/"));
  if (existsSync(target)) throw Error("Duplicate record at "+target);
  const original = inventory(source);
  cpSync(source,target,{recursive:true,errorOnExist:true,force:false});
  verify(target,original);
  if (kind==="structures" || kind==="decks")
    write(join(target,"frame.json"),{format:FRAME_FORMAT,version:1,origin});
  if (cells.length>1) write(join(target,"coverage.json"),cells);
}

function geometryFor(place,path) {
  const projection = createProjection(place.origin);
  const map = [...readOsmFeatures(place.osm,projection)];
  const { land } = placeLand(place,projection,map,path);
  const buildings = new Map(placeBuildings(place,projection,land).map(b=>[b.key,b.area.map(poly=>poly[0])]));
  const features = readAsDrawn(map,land).features;
  const lines = new Map(features.filter(f=>f.line).map(f=>[f.source_key,f.line]));
  // A retaining-wall ID names the first way of a survey-dependent
  // group. The map alone proves membership only for isolated barriers.
  const barriers = features.filter(f => f.line?.length >= 2 && classify(f)?.kind === "barrier");
  const groups = wallGroups(barriers, lines);
  const walls = new Map(groups.flatMap(({ways}) => ways.map(key => [key,ways])));
  const spots = new Map(structureSpots(features,findStructures(features),()=>true).map(s=>[s.id,s]));
  function geometry(kind,id,folder) {
    if (kind==="pieces") {
      const piece = readPiece(join(folder,"piece.json"),projection);
      return {rings:[piece.footprint.map(([x,z])=>[x,-z])]};
    }
    if (kind==="structures") {
      const body = read(join(folder,"structure.json"));
      return {lines:body.roadways.flatMap(r=>r.ways.map(w=>{
        const line = lines.get(w.key);
        if (!line) throw Error(folder+": missing way "+w.key);
        if (!w.s) return line;
        const S=[0];
        for (let i=1;i<line.length;i++) S.push(S.at(-1)+Math.hypot(line[i][0]-line[i-1][0],line[i][1]-line[i-1][1]));
        const [a,b]=w.s;
        return [pointAt(line,S,a).p,...line.filter((_,i)=>S[i]>a && S[i]<b),pointAt(line,S,Math.min(b,S.at(-1))).p];
      }))};
    }
    if (kind==="spots") {
      const key=spotIdOf(id);
      const item=spots.get(key);
      if (item) return item.kind === "bridge_end" ? {lines:item.ways.map(key=>lines.get(key))} : {points:[item.at]};
      if (key?.startsWith("building_height:")) return geometry("buildings",key.split(":")[1],folder);
      const wall = /^retaining_wall:(w[0-9]+)$/u.exec(key);
      if (wall && walls.has(wall[1])) {
        const ways = walls.get(wall[1]);
        if (ways.length !== 1) throw Error(folder+": joined wall "+ways.join(", ")+" needs the original report to verify its coverage");
        return {lines:[lines.get(wall[1])]};
      }
      if (key?.startsWith("deck:")) return geometry("decks",key.split(":")[1],folder);
    }
    if (kind==="buildings" && buildings.has(id)) return {rings:buildings.get(id)};
    if (kind==="decks" && lines.has(id)) return {lines:[lines.get(id)]};
    throw Error(folder+": no unambiguous source geometry for this record");
  }
  return (kind,id,folder) => cellsTouched(projection,geometry(kind,id,folder));
}

export function migrate(recipe,dest) {
  using inputs = buildInputs();
  const { place, placePath: path } = inputs.recipe(recipe);
  validatePlace(place,{path});
  const source = place.world;
  if (existsSync(dest) || !source) throw Error("Expected place.world and a fresh destination: "+dest);
  const frame=read(member(source,"frame.json"));
  if (frame.format!==FRAME_FORMAT || frame.version!==1 || frame.place!==place.id ||
      frame.origin.lon!==place.origin.lon || frame.origin.lat!==place.origin.lat)
    throw Error(source+": expected the original place frame");
  const cellsFor=geometryFor(place,path);
  using work=mkdtempDisposableSync(join(dirname(dest),".migrate-"));
  const root=join(work.path,"tree");
  const selection=member(root,"selections/"+place.id);
  mkdirSync(selection,{recursive:true});
  write(join(selection,"frame.json"),selectionFrame(place.id,place.origin));
  const seen=new Set(), cells=new Set();
  function visit(dir,depth) {
    for (const entry of readdirSync(dir,{withFileTypes:true})) {
      const name=entry.name, file=member(dir,name);
      if (entry.isDirectory() && kinds.includes(name)) {
        for (const record of readdirSync(file,{withFileTypes:true})) {
          const key=name+"/"+record.name;
          if (seen.has(key) || !record.isDirectory()) throw Error("Duplicate or invalid record: "+key);
          seen.add(key);
          const folder=member(file,record.name);
          const coverage=cellsFor(name,record.name,folder);
          for (const cell of coverage) cells.add(cell);
          fileRecord(folder,root,name,record.name,coverage,place.origin);
        }
      } else if (entry.isDirectory() && depth<3 && (depth ? /^[23456789CFGHJMPQRVWX]{2}$/u : /^[23456789CFGHJMPQRVWX]{4}$/u).test(name)) visit(file,depth+1);
      else if (entry.isFile() && !depth && ["stage.json","README.md"].includes(name)) cpSync(file,join(selection,name));
      else if (entry.isFile() && ((!depth && name==="frame.json") ||
        /^(open|summary|suspects|suspects-summary)\.(md|json)$|^(roof-heights|roof-shapes|decks|trees)\.json$/u.test(name))) continue;
      else if (name==="wall-purposes.json")
        throw Error(file+": reconcile legacy wall reviews with the original report before migration (docs/WORLD_STORAGE.md)");
      else throw Error(file+": unclassified legacy input");
    }
  }
  visit(source,0);
  loadWorldTree(root,{origin:place.origin,placeId:place.id,placeCells:[...cells]});
  renameSync(root,dest);
  return seen.size;
}

if (import.meta.main) {
  if (process.argv.length!==4) throw Error("Expected <place.json> <fresh-tree>");
  console.log("Migrated records:",migrate(resolve(process.argv[2]),resolve(process.argv[3])));
}
