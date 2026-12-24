import assert from "node:assert/strict";
import test from "node:test";
import { affected, dependents, edgeSamples, checkEdges, surveyDelta } from "./bench/locality.mjs";

const tiles = { a:[0,0,10,10], b:[10,0,20,10], c:[20,0,30,10], d:[0,10,10,20] };
const point = x => [x,5,x,5];
test("move, deletion, overlap and corner contact include both sides", () => {
  assert.deepEqual(affected(tiles,[point(2)],[point(28)],1),{direct:["a","c"],read:["a","c"]});
  assert.deepEqual(affected(tiles,[point(9)],[],2),{direct:["a"],read:["a","b"]});
  assert.deepEqual(affected(tiles,[],[[10,10,10,10]],0).direct,["a","b","d"]);
  assert.throws(()=>affected(tiles,[point(NaN)],[],2),/bounds/);
  assert.throws(()=>affected(tiles,[],[],-1),/margin/);
});

test("old and new dependents propagate past spatial margins and terminate on cycles", () => {
  const old = new Map([["road",["gone"]]]);
  const next = new Map(Array.from({length:100},(_,i)=>[i,[i+1]]));
  next.set("road",[0]);
  next.set(100,[0]);
  const touched = dependents(["road"],old,next);
  assert.equal(touched.size,103);
  assert.ok(touched.has(100) && touched.has("gone"));
});

test("a displaced endpoint or absent evidence cannot certify a seam", () => {
  const sample = (rect,h) => edgeSamples({vertices:[[0,0],[10,0],[0,10],[10,10]].map(([x,y])=>({
    point:[x+rect[0],y],height:h})),triangles:[{corners:[0,1,2]},{corners:[2,1,3]}]},rect);
  const pair = {"16/1/1":sample(tiles.a,2),"16/2/1":sample(tiles.b,2)};
  assert.equal(checkEdges(pair,Object.keys(pair)),1);
  assert.throws(()=>checkEdges(pair,[...Object.keys(pair),"16/3/1"]),/Missing/);
  pair["16/2/1"] = sample(tiles.b,3);
  assert.throws(()=>checkEdges(pair,Object.keys(pair)),/mismatch/);
});

test("an incompatible raster cannot produce an empty delta", () => {
  const a = {width:1,height:1,left:0,top:1,dx:1,dy:1,value:()=>0};
  assert.throws(()=>surveyDelta(a,{...a,top:2}),/grid/);
});

test("the bounded sampler rejects a missing neighbour and restores the original reader", async () => {
  const { boundedSurvey } = await import("./bench/locality.mjs");
  const grid = { left:0,top:2,dx:1,dy:1,value:()=>1 };
  const raster = {gridAt:()=>grid};
  const projection = {toPlan:p=>p};
  const read = () => grid.value(0,0);
  const rect = [1000,0,2000,2000];
  assert.throws(()=>boundedSurvey(raster,projection,rect,0,read),/outside/);
  assert.equal(boundedSurvey(raster,projection,rect,1000,read),1);
  assert.equal(read(),1);
});

test("a height-only edit is visible even at unchanged coordinates", () => {
  const a = {width:1,height:1,left:0,top:1,dx:1,dy:1,value:()=>0};
  const projection = {toPlan:p=>p};
  assert.deepEqual(surveyDelta(a,a,projection),[]);
  assert.deepEqual(surveyDelta(a,{...a,value:()=>2},projection),[[500,500,500,500]]);
  assert.throws(()=>surveyDelta(a,{...a,value:()=>null},projection),/no-data/);
});

test("a stale assembly key ignoring heights would reuse different geometry", async () => {
  const {stageCache} = await import("../pipeline/lib/solve-cache.mjs");
  const fixture = {id:"made-up",origin:{lon:3,lat:9}};
  const task = (height, lon=3) => stageCache({...fixture,origin:{lon,lat:9}}, "window",
    {mesh:{vertices:[{point:[0,0],height}]},opts:{name:"16/1/1"}}).key;
  assert.notEqual(task(0),task(1));
  assert.notEqual(task(1),task(1,4));
});
