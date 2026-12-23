import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { meshInputs, captureSlice } from "./bench/mesh-inputs.mjs";
import { audited, cacheAccess } from "./bench/reuse-scope.mjs";

function input() {
  const no = () => false;
  const shared = {keep:new Set(["11,21","10,20"]),wet:new Set()};
  return [{tile:{owner:new Int32Array([1]),cuts:[]}, cells:1,G:2,
    survey:{cells:1,G:2},outlineMm:0,verticalM:1,wetSlack:false,waterM:null,
    border:{rect:[0,0,2,2],keepOff:[1,1,1,1], keep:no, wet:no},
    isGround:()=>true,isWater:no,isFlat:no,keepsShape:no,verticalOf:()=>1},
    {name:"18/1/1",level:0,ox:10,oy:20,shared,heights:new Float64Array(4)}];
}

test("the local mesh binds exact heights, cuts, owner policy and shared sides",()=>{
  const base = meshInputs(...input());
  for (const edit of [
    (o,m)=>m.heights[0]=-0, (o,m)=>m.heights[1]=Number.MIN_VALUE,
    (o,m)=>m.shared.keep.delete("11,21"), (o,m)=>m.shared.wet.add("10,20"),
    o=>o.isWater=i=>i===1, o=>o.tile.owner[0]=-1, o=>o.border.keepOff[0]++,
    o=>o.tile.cuts.push({cell:0,triangles:[{owner:3,corners:[]}]}),
    o=>o.verticalM++, (o,m)=>m.ox++, (o,m)=>m.level++,
  ]) {
    const args=input();
    edit(...args);
    assert.notDeepEqual(meshInputs(...args).key,base.key,String(edit));
  }
  const args=input();
  args[1].shared.keep=new Set(["10,20","11,21","0,0"]);
  assert.deepEqual(meshInputs(...args).key,base.key);
  assert.throws(()=>base.options.border.keep([3,0]),/outside/);
  assert.throws(()=>base.options.isWater(5),/owner/);
  assert.throws(()=>meshInputs({...args[0],other:1},args[1]),/Unexpected/);
});

test("window ranks cover cells and cut-only owners and reverse in output order",()=>{
  function window(a,b,edit=()=>{}) {
    const [o,m]=input();
    o.cells=o.survey.cells=2;
    m.heights=new Float64Array(9);
    o.tile={owner:new Int32Array([b,-2,-1,b]),
      cuts:[{cell:1,triangles:[a,b].map(owner=>({owner,corners:[]}))}]};
    o.isGround=i=>i>=0;
    o.verticalOf=i=>i===a?2:1;
    edit(o);
    return meshInputs(o,m);
  }
  const full=window(23,38), crop=window(0,18);
  assert.deepEqual(crop.key,full.key);
  const {owner,cuts}=crop.options.tile;
  assert.deepEqual([...owner],[1,-2,-1,1]);
  assert.deepEqual(cuts[0].triangles.map(t=>t.owner),[0,1]);
  assert.equal(crop.options.verticalOf(0),2);
  const result={triangles:[{owner:1},{owner:0}],worstOf:new Map([[1,2],[0,3]])};
  for(const [w,a,b] of [[full,23,38],[crop,0,18]]) {
    const restored=w.restore(structuredClone(result));
    assert.deepEqual(restored.triangles,[{owner:b},{owner:a}]);
    assert.deepEqual([...restored.worstOf],[[b,2],[a,3]]);
  }
  for(const changed of [window(38,23),window(23,23),window(23,38,o=>o.verticalOf=()=>1),
    window(23,38,o=>o.tile.owner[0]=23),window(23,38,o=>o.tile.cuts[0].triangles.reverse())])
    assert.notDeepEqual(changed.key,full.key);
});

test("refuse slice drift and restore audit around nested cache reads",()=>{
  const source=readFileSync(new URL("../pipeline/lib/slice.mjs",import.meta.url),"utf8");
  assert.throws(()=>captureSlice(source+" "),/slice/);
  assert.equal(captureSlice(source).match(/meshWindow\(\{/g).length,2);
  const read=()=>existsSync(import.meta.filename);
  assert.throws(()=>audited(()=>{assert.ok(cacheAccess(read)); read();}),/Undeclared/);
  assert.throws(()=>audited(()=>cacheAccess(()=>audited(read))),/Undeclared/);
  assert.ok(read());
});

test("border lookup indexes both sets once and includes points on either side of bucket boundaries", async () => {
  const { indexBorders } = await import("../pipeline/lib/mesh-inputs.mjs");
  const shared = {keep:new Set(),wet:new Set()};
  for (const x of [-256001,-256000,-1,0,1,255999,256000,256001]) {
    for (const y of [-1,0,1,256000]) {
      shared.keep.add(x+","+y);
      if (y !== 0) shared.wet.add(x+","+y);
    }
  }
  const rows = Object.fromEntries(Object.entries(shared).map(([kind,set])=>[kind,[...set]]));
  const local = indexBorders(shared);
  for (const set of Object.values(shared)) set[Symbol.iterator] = () => assert.fail("rescanned shared points");
  for (const kind of ["keep","wet"]) {
    for (const [ox,oy,width] of [[-256000,0,256000],[-1,-1,2],[0,0,256000],[-256001,-1,512002]]) {
      const expected = rows[kind].filter(id => {
        const [x,y] = id.split(",").map(Number);
        return x>=ox && x<=ox+width && y>=oy && y<=oy+width;
      });
      assert.deepEqual(local(kind,ox,oy,width),new Set(expected));
    }
  }
});

test("a grouped mesh restores the new partition including errors and excludes OTHER",async()=>{
  const {meshTile}=await import("../pipeline/lib/far-mesh.mjs");
  function group(a,b) {
    const [o,m]=input();
    o.cells=2;
    o.G=1000;
    o.tile.owner=new Int32Array([0,a,0,b]);
    o.border.rect=[1000,0,2000,2000];
    const zero=()=>0;
    o.survey={cells:2,G:1000,heightAt:zero,rawAt:zero,at:zero};
    m.heights=new Float64Array(9);
    m.shared.keep.clear();
    o.isGround=i=>i>0;
    o.isDropped=i=>i===a;
    m.level=2;
    return [o,m];
  }
  const source=meshInputs(...group(9,42));
  const target=group(1,5);
  const crop=meshInputs(...target);
  assert.deepEqual(crop.key,source.key);
  const fresh=meshTile(target[0]);
  assert.deepEqual(new Set(fresh.triangles.map(t=>t.owner)),new Set([1,5]));
  const restored=crop.restore(meshTile(source.options));
  assert.deepEqual(restored,fresh);
  assert.deepEqual([...restored.worstOf],[...fresh.worstOf]);
  target[0].isDropped=()=>false;
  assert.notDeepEqual(meshInputs(...target).key,source.key);
});
