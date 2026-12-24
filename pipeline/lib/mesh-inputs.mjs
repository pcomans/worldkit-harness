import { meshTile } from "./far-mesh.mjs";

// A terrain window: its key and how it is meshed from what the key holds.
// The saved result is bound to this file and what it imports
// (solver-sources.mjs), so nothing outside may change a window's mesh.
// Bind each window to the exact survey samples, partition, owner answers
// and border membership the mesher can observe. Use the same answers on
// misses. Raw height bytes preserve signed zero and missing samples.
function bytes(value, type, length) {
  if (!(value instanceof type) || value.length!==length) throw Error("Unexpected mesh buffer");
  return Buffer.from(value.buffer,value.byteOffset,value.byteLength).toString("base64");
}

export function meshInputs(options,{name,level,ox,oy,shared,heights}) {
  const {tile:partition,cells,G,survey,border,outlineMm,verticalM,wetSlack,waterM,
    isGround,isWater,isFlat,isDropped,keepsShape,verticalOf,...unknown} = options;
  const {owner,cuts,...tileExtra} = partition;
  const {rect,keepOff,keep,wet,...borderExtra} = border;
  if ([unknown,tileExtra,borderExtra].some(v=>Object.keys(v).length))
    throw Error("Unexpected mesh inputs");
  const W=cells*G;
  if (W!==survey.cells*survey.G) throw Error("Survey extent differs from mesh");
  // Owners are indices into this build's partition. Rank the whole
  // window, including owners found only in cuts. Negative codes retain
  // their meanings. The mesher sees the same ranks as the archive.
  if (!(owner instanceof Int32Array)) throw Error("Unexpected mesh buffer");
  const codes=new Set(owner);
  codes.add(-1);
  for (const cut of cuts) for (const t of cut.triangles) codes.add(t.owner);
  const originals=[...codes].filter(code=>code>=0).sort((a,b)=>a-b);
  const ranks=new Map(originals.map((code,i)=>[code,i]));
  const rank=code=>code<0 ? code : ranks.get(code);
  const tile={
    owner:owner.map(rank),
    cuts:cuts.map(c=>({...c,triangles:c.triangles.map(t=>({...t,owner:rank(t.owner)}))})),
  };
  const key={name,level,ox,oy,cells,G,outlineMm,verticalM,wetSlack,waterM,
    owner:bytes(tile.owner,Int32Array,cells*cells),cuts:tile.cuts,rect,keepOff,
    survey:[survey.cells,survey.G,bytes(heights,Float64Array,(survey.cells+1)**2)]};
  const resolved={...options,tile,border:{rect,keepOff}};
  for (const [kind,fn] of Object.entries({isGround,isWater,isFlat,isDropped,keepsShape,verticalOf})) {
    if (kind==="isDropped" && fn===undefined) continue;
    const answers=new Map();
    for (const code of codes) answers.set(rank(code),fn(code));
    key[kind]=answers;
    resolved[kind]=code=>{
      if (!answers.has(code)) throw Error("Unexpected mesh owner "+code);
      return answers.get(code);
    };
  }
  // These are membership predicates only. The points given are those of the
  // whole window with its margin. Refuse any wider observation.
  for (const kind of ["keep","wet"]) {
    const local=shared[kind];
    key[kind]=[...local].sort();
    resolved.border[kind]=([x,y])=>{
      if (!(x>=0 && x<=W && y>=0 && y<=W)) throw Error("Border read outside mesh window");
      return local.has((x+ox)+","+(y+oy));
    };
  }
  function restore(mesh) {
    function original(i) {
      if (originals[i]===undefined) throw Error("Unexpected mesh owner rank "+i);
      return originals[i];
    }
    for (const triangle of mesh.triangles) triangle.owner=original(triangle.owner);
    const worstOf=new Map();
    for (const [i,error] of mesh.worstOf) worstOf.set(original(i),error);
    mesh.worstOf=worstOf;
    return mesh;
  }
  return {key,options:resolved,solve:()=>meshTile(resolved),restore};
}
