// Bind each window to the exact survey samples, partition, owner answers
// and border membership the mesher can observe. Use the same answers on
// misses. Raw height bytes preserve signed zero and missing samples.
function bytes(value, type, length) {
  if (!(value instanceof type) || value.length!==length) throw Error("Unexpected mesh buffer");
  return Buffer.from(value.buffer,value.byteOffset,value.byteLength).toString("base64");
}

// The two point sets are complete before meshing begins. Bucket in plan
// millimetres once per partition. A bucket only selects candidates, and
// both adjoining windows include points exactly on their common edge.
export function indexBorders(shared) {
  const bucket = n => Math.floor(n / 256000);
  const tables = {};
  for (const kind of ["keep", "wet"]) {
    const cells = tables[kind] = new Map();
    for (const id of shared[kind]) {
      const [x, y] = id.split(",").map(Number);
      if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || id !== x + "," + y)
        throw Error("Unexpected shared point " + id);
      const cell = bucket(x) + "," + bucket(y);
      if (!cells.has(cell)) cells.set(cell, []);
      cells.get(cell).push({ x, y, id });
    }
  }
  return (kind, ox, oy, width) => {
    const local = new Set();
    for (let i = bucket(ox); i <= bucket(ox + width); i++) {
      for (let j = bucket(oy); j <= bucket(oy + width); j++) {
        for (const { x, y, id } of tables[kind].get(i + "," + j) ?? []) {
          if (x >= ox && x <= ox + width && y >= oy && y <= oy + width) local.add(id);
        }
      }
    }
    return local;
  };
}

export function partitionInputs() {
  let previous, lookup;
  return (options, meta) => {
    if (previous !== meta.shared) {
      previous = meta.shared;
      lookup = indexBorders(previous);
    }
    return meshInputs(options, meta, lookup);
  };
}

export function meshInputs(options,{name,level,ox,oy,shared,heights},lookup = indexBorders(shared)) {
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
  // These are membership predicates only. Include the whole partition
  // window (including its margin), and refuse any wider observation.
  for (const kind of ["keep","wet"]) {
    const local = lookup(kind, ox, oy, W);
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
  return {key,options:resolved,restore};
}
