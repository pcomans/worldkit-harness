// What a hosted world costs to upload and a phone to download, with a file for each tile and with tiles
// sharing files (tools/lib/world-host.mjs), in two made-up worlds. Nothing is published.
//
//   node tests/bench/tile-bundles.mjs
import { brotliCompressSync, constants } from "node:zlib";
import { digest } from "../../pipeline/lib/file-inventory.mjs";
import { contentUri, subtreeUri, tileOfUri, tileSizeM, tilesUnder } from "../../pipeline/lib/quad-grid.mjs";
import { planWorld, upload } from "../../tools/lib/world-host.mjs";

const PRICE = { put: 5 / 1e6, look: 0.4 / 1e6 }; // dollars: https://vercel.com/docs/vercel-blob/usage-and-pricing
const sent = new Map();
/** Bytes on the way to a player: the store sends objects with Brotli. Level 4 stands in for its setting. */
const wire = (id, read) => sent.get(id) ?? sent.set(id, brotliCompressSync(read(), { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }).length).get(id);
const random = (seed) => () => ((seed = (Math.imul(seed ^ (seed >>> 15), 1 | seed) + 0x6d2b79f5) | 0) >>> 0) / 2 ** 32;

const noise = (bytes, roll, mask = 0xffffffff) => {
  const words = new Uint32Array(Math.ceil(bytes / 4));
  for (let i = 0, v = roll() * 2 ** 32 | 1; i < words.length; i++) { v ^= v << 13; v ^= v >>> 17; v ^= v << 5; words[i] = v & mask; }
  return Buffer.from(words.buffer, 0, bytes);
};

/** A made-up tile: about 5 KB of text that tiles have in common but for its numbers, then `bin` bytes of points. */
function tile(path, bin, roll) {
  const accessors = Array.from({ length: 24 }, (_, i) => ({ bufferView: i, componentType: 5123, count: roll() * 999 | 0, type: "VEC3", min: [0, 0, 0], max: [roll() * 65535 | 0, 65535, roll() * 65535 | 0], extensions: { EXT_meshopt_compression: { buffer: 0, byteStride: 8, mode: "ATTRIBUTES" } } }));
  const points = noise(bin, roll, 0x3fff0fff); // about as hard to compress as real ones: to 0.6 to 0.7 of their size
  return Buffer.concat([Buffer.from(JSON.stringify({ path, matrix: Array.from({ length: 12 }, roll), accessors })), points]);
}

/** A world of `n` by `n` coarsest tiles. In the middle `core` by `core` of them it goes down to the finest, with painted streets. */
function world(n, core, bin) {
  const roll = random(7), objects = new Map(), pages = new Map(), files = [];
  const part = (bytes) => ({ id: digest(bytes), size: bytes.length, read: () => bytes });
  const page = (L, x, y) => {
    const path = subtreeUri(L, x, y);
    if (!pages.has(path)) pages.set(path, { bytes: Buffer.from(`subtree ${path}`.padEnd(1700, "\0")), tiles: {}, streets: {} });
    return pages.get(path);
  };
  for (const x of [0, 1]) page(0, x, 0);
  const [x0, y0] = [5200, 11600];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const [x, y] = [x0 + i, y0 + j], from = page(14, x, y);
    page(7, x >> 7, y >> 7);
    const dense = [i, j].every((k) => Math.abs(k - n / 2 + 0.5) < core / 2);
    for (const { L, x: tx, y: ty } of [{ L: 14, x, y }, ...(dense ? [15, 16, 17, 18].flatMap((L) => tilesUnder(14, x, y, L)) : [])]) {
      const path = contentUri(L, tx, ty), full = dense && roll() < 0.7;
      from.tiles[path] = part(tile(path, full ? bin[L] * (0.4 + 1.2 * roll()) | 0 : 1300, roll));
      if (full && L >= 16) from.streets[path] = { paint: part(noise({ 16: 150e3, 17: 88e3, 18: 64e3 }[L] * (0.4 + 1.2 * roll()) | 0, roll)), direction: part(noise(700, roll)), detail: part(noise(1200, roll)) };
      files.push(path);
    }
  }
  return { objects, pages, files, at: (path) => { const t = tileOfUri(path); return pages.get(subtreeUri(14, t.x >> (t.L - 14), t.y >> (t.L - 14))); } };
}

/** A store that counts what it is asked, as the Blob store bills it: a look for each file's details and each read of a new file. */
function counting() {
  const data = new Map(), asked = { put: 0, look: 0 };
  return { asked, async read(key, id) {
    asked.look++;
    if (!data.has(key)) return null;
    if (!data.get(key).seen) asked.look++;
    data.get(key).seen = true;
    return { etag: data.get(key).id, ...(id ? { verified: data.get(key).id } : { bytes: data.get(key).bytes }) };
  }, async write(key, bytes) { asked.put++; data.set(key, { id: digest(bytes), bytes: key.startsWith("channels") ? bytes : null }); } };
}

/** The tiles a player at the middle of tile (x, y) of the finest level draws or asks for, as player/src/stream.rs chooses them. */
function wanted(all, X, Y, far = 10_000) {
  const { W, H } = tileSizeM(18, Y), out = new Set();
  const reach = (L) => Math.max((26_214.4 / 2 ** L) * 771, 200);
  const away = ({ L, x, y }) => { const n = 2 ** (18 - L), gap = (v, a) => Math.max(a - v, v - a - n, 0); return Math.hypot(gap(X + 0.5, x * n) * W, gap(Y + 0.5, y * n) * H); };
  const visit = (t) => { const path = contentUri(t.L, t.x, t.y); if (!all.has(path)) return; out.add(path); if (t.L < 18 && away(t) < reach(t.L)) tilesUnder(t.L, t.x, t.y, t.L + 1).forEach(visit); };
  for (const path of all) { const t = tileOfUri(path); if (t.L === 14 && away(t) <= far) visit(t); }
  return out;
}

const MB = (n) => (n / 1e6).toFixed(2) + " MB";
for (const [name, made, spots] of [
  ["Coarsest tiles only, 64 by 64", () => world(64, 0), [[0, 0], [5, 3], [8, 8], [11, 14]]],
  ["A city of 4 by 4 in 32 by 32", () => world(32, 4, { 14: 200e3, 15: 90e3, 16: 190e3, 17: 80e3, 18: 110e3 }), [[0, 0], [-1, 0], [0, -1], [-1, -1]]],
]) {
  const w = made(), all = new Set(w.files), n = w.files.length;
  // Before: a file for each tile, picture and page, as they were published until now.
  const separate = new Map(), pageFile = new Map();
  const put = ({ id, read }) => (separate.set(id, read), id);
  for (const [path, { bytes, tiles, streets }] of w.pages) {
    const ids = (map) => Object.fromEntries(Object.entries(map).map(([k, v]) => [k, v.read ? put(v) : ids(v)]));
    const text = Buffer.from(JSON.stringify({ subtree: bytes.toString("base64"), tiles: ids(tiles), streets: ids(streets), children: {} }));
    pageFile.set(path, digest(text));
    separate.set(digest(text), () => text);
  }
  const of = (path) => { const page = w.at(path); return [page.tiles[path], ...Object.values(page.streets[path] ?? {})].map(({ id }) => id); };
  const before = new Map(w.files.map((path) => [path, of(path)]));
  const start = performance.now();
  const plan = planWorld(w.objects, w.pages, {});
  const took = performance.now() - start;
  const store = counting();
  await upload(store, plan, "new");
  const first = { ...store.asked };
  await upload(store, plan, plan.id);
  const again = store.asked.look - first.look;
  const once = separate.size + 2;
  const cost = (put, look) => "$" + (put * PRICE.put + look * PRICE.look).toFixed(4);
  console.log(`\n${name}: ${n} tiles`);
  console.log(`  before: ${once} uploads, ${3 * once} looks, ${cost(once, 3 * once)}`);
  console.log(`  after:  ${first.put} uploads, ${first.look} looks, ${cost(first.put, first.look)}; ${again} looks to publish it again; planned in ${took | 0} ms`);
  const sizes = [...plan.objects].map(([, read]) => read().length).sort((a, b) => a - b), ways = [...plan.objects].map(([id, read]) => wire(id, read)).sort((a, b) => a - b);
  const about = (v) => `mean ${v.reduce((a, b) => a + b) / v.length | 0}, middle ${v[v.length >> 1]}, most ${v.at(-1)}`;
  console.log(`  bytes a file: ${about(sizes)}; as sent: ${about(ways)}`);
  // After: which file holds each tile, and which page names it.
  const now = new Map(), leaf = new Map();
  for (const [id, read] of plan.objects) {
    if (read()[0] !== 123 || !read().includes('"subtrees"')) continue;
    const page = JSON.parse(read());
    for (const [path, [file]] of Object.entries(page.tiles)) now.set(path, [page.files[file], ...Object.values(page.streets[path] ?? {}).map(([f]) => page.files[f])]);
    for (const path of Object.keys(page.subtrees)) leaf.set(path, id);
  }
  const middle = tileOfUri(w.files.find((_, i) => i === 0));
  for (const reach of [10_000, 2_000]) {
    const totals = [0, 0, 0, 0];
    for (const [i, j] of spots) {
      const half = Math.sqrt(w.pages.size - 3) / 2 | 0, want = wanted(all, (middle.x + half + i) * 16 + 5, (middle.y + half + j) * 16 + 9, reach);
      const blocks = new Set([...want].filter((p) => tileOfUri(p).L === 14).map((p) => { const t = tileOfUri(p); return subtreeUri(14, t.x, t.y); }));
      const a = new Set([...[...want].flatMap((p) => before.get(p)), ...[...blocks].map((p) => pageFile.get(p))]), b = new Set([...[...want].flatMap((p) => now.get(p)), ...[...blocks].map((p) => leaf.get(p))]);
      totals[0] += a.size; totals[2] += b.size;
      for (const id of a) totals[1] += wire(id, separate.get(id));
      for (const id of b) totals[3] += wire(id, plan.objects.get(id));
    }
    const [fa, ba, fb, bb] = totals.map((t) => t / spots.length);
    console.log(`  a player that sees ${reach / 1000} km: before ${fa | 0} files, ${MB(ba)}; after ${fb | 0} files, ${MB(bb)} (${(bb / ba).toFixed(2)} times)`);
  }
}
