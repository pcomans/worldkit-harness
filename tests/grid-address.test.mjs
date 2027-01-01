import test from "node:test";
import assert from "node:assert/strict";
import { ancestors, cellBounds, cellIndexOf, cellOf, codeAt, commonSquare, indexOf, columns, lineLat, lineLon, parseTileId, span, tileBounds } from "../pipeline/lib/quad-grid.mjs";

test("T2 names, cell bounds and all ancestors agree on both sides of every root", () => {
  for (const y of [0,1,10000,32767,32768,50003,60003,65535]) {
    const wide = span(16,y), all = columns(16,y);
    for (const x of [0,1,17,12345,all/2-1,all/2,all/2+17,all-1]) {
      const id = codeAt(x,y);
      const lon = lineLon(16,x*wide), lat = lineLat(16,y);
      assert.equal(cellOf(lat,lon),id);
      assert.deepEqual(cellIndexOf(lat,lon),[x,y]);
      assert.deepEqual(indexOf(id),[x,y]);
      const bounds = cellBounds(id);
      assert.deepEqual(bounds,{west:lon,east:lineLon(16,(x+1)*wide),south:lat,north:lineLat(16,y+1)});
      const parents = ancestors(id);
      assert.equal(parents.length,wide>1?10:17);
      assert.equal(parents.at(-1),"");
      for (const parent of parents.slice(0,-1)) {
        const t = parseTileId(parent);
        const outer = tileBounds(t.L,t.x,t.y);
        assert.ok(outer.west<=bounds.west && outer.east>=bounds.east && outer.south<=bounds.south && outer.north>=bounds.north);
        assert.equal(commonSquare([id,parent]),parent);
      }
    }
  }
  assert.equal(cellOf(90,180),"16/0/65535");
  assert.equal(cellOf(-90,-180),"16/0/0");
  assert.throws(()=>indexOf("15/1/2"),/T2/);
  assert.throws(()=>indexOf("84222222+"),/grid/);
});
