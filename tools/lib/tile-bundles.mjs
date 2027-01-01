// Which tiles of a hosted world share a file (docs/PUBLISHING.md, Runtime files and caching).
import { deflateRawSync } from "node:zlib";

/** At most the square this many levels up shares a file: 16 by 16 tiles. */
const UP = 4;
/** The most a shared file holds: a player keeps it in memory while its tiles are asked for. */
const WHOLE = 2 << 20;

/**
 * Groups `items`, each { L, x, y, size } with others of its level, by the square of the grid they lie in:
 * the largest whose file holds at most WHOLE bytes and takes at most `sent` on the way to a player.
 * Nothing outside a square decides about it, so where nothing changed the files are the same again.
 * pack(items): a group's file. Returns [{ L, x, y, items }]: the square, and what lies in it.
 */
export function squares(items,sent,pack) {
  // The store compresses what it sends, mostly with Brotli. The quickest deflate comes out somewhat larger,
  // and tells the many small tiles that are the same text over and over from those full of points.
  const fits = group => {
    if (group.length===1) return true;
    if (group.reduce((sum,item)=>sum+item.size,0)>WHOLE) return false;
    const file = pack(group);
    return file.length<=sent || deflateRawSync(file,{level:1}).length<=sent;
  };
  const divide = (items,up) => [...Map.groupBy(items,item=>(item.x>>up)+"/"+(item.y>>up)).values()]
    .flatMap(group => fits(group) ? {L:group[0].L-up,x:group[0].x>>up,y:group[0].y>>up,items:group} : divide(group,up-1));
  const sorted = items.toSorted((a,b)=>a.L-b.L || a.y-b.y || a.x-b.x);
  return [...Map.groupBy(sorted,item=>item.L).values()].flatMap(level => divide(level,UP));
}
