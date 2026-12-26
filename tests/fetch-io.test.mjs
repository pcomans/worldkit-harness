// The fetch's real io and its downloading steps (docs/FETCH.md), against a
// hand-made server on 127.0.0.1: the byte limit (one running total of
// every body, parallel downloads included; a share set aside per point
// cloud node), checks run on the `.part` file before it takes its name
// (a failed download leaves the old file), the region file's MD5 and
// cache, the terrain's checks, the point cloud's nodes, and a hierarchy
// that loops. Nothing here reaches the network.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";

import { loadPlace } from "../pipeline/lib/place.mjs";
import { readTerrainGrid } from "../pipeline/lib/terrain-raster.mjs";
import { dryRunIo, exportTiffBound, fetchPlace, fetchPointCloud, fetchRegionFile, fetchTerrain, networkIo, stagedPath } from "../tools/lib/fetch-flow.mjs";
import { fetchCommand } from "../tools/lib/fetch-command.mjs";
import { MAX_EXPORT_PIXELS, MAX_IMAGE_PX, recordedSnapshot, requestPieces, terrainRequest } from "../tools/lib/fetch-plan.mjs";
import { eptBoxOf, planEptNodes } from "../tools/lib/point-cloud-fetch.mjs";
import { NO_DATA, writeGeoTiff } from "../tools/lib/terrain-pieces.mjs";
import { CATALOG, fakeMeta } from "./fetch-fakes.mjs";
import { eptSourcesOf } from "./fixtures/point-cloud.mjs";
import { PLACE_PATH } from "./fixtures/synthetic/place.mjs";
import { drawn, syntheticPlace, temporaryDir } from "./helpers.mjs";

// No test may reach a machine's own backup; those that need one name a folder.
process.env.WK_INPUTS_REMOTE = "";

const quiet = () => {};
const md5Of = (buffer) => createHash("md5").update(buffer).digest("hex");

// A server of routes: path → { status, headers, body (Buffer), chunk (bytes
// a write, default all), head (headers for HEAD) } or a function of the
// request returning one. Counts GETs per path.
async function serve(routes) {
  const gets = new Map();
  const state = { open: 0 }; // GET bodies still being sent
  const server = createServer((request, response) => {
    const path = request.url;
    let route = routes[path] ?? routes[new URL(path, "http://x").pathname];
    if (typeof route === "function") route = route(request);
    if (!route) {
      response.statusCode = 404;
      return response.end();
    }
    // { reset: true }: the connection is cut before any answer.
    if (route.reset) return request.socket.destroy();
    if (request.method === "HEAD") {
      response.writeHead(route.status ?? 200, route.head ?? { "content-length": String(route.body?.length ?? 0), ...(route.etag ? { etag: `"${route.etag}"` } : {}) });
      return response.end();
    }
    gets.set(path, (gets.get(path) ?? 0) + 1);
    state.open += 1;
    // Sent in full (or cut off): a body still being sent is open.
    let ended = false;
    const end = () => { if (!ended) { ended = true; state.open -= 1; } };
    response.on("finish", end);
    response.on("close", end);
    response.writeHead(route.status ?? 200, route.headers ?? { "content-length": String(route.body.length) });
    const body = route.body ?? Buffer.alloc(0);
    const chunk = route.chunk ?? body.length;
    let at = 0;
    // The last chunk ends the response with it.
    const next = () => {
      if (at + chunk >= body.length) return response.end(body.subarray(at));
      response.write(body.subarray(at, at + chunk));
      at += chunk;
      return setTimeout(next, 2);
    };
    return next();
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { routes, url: (path) => `http://127.0.0.1:${server.address().port}${path}`, gets, state, close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(done); }) };
}

const files = (dir) => readdirSync(dir, { recursive: true }).filter((f) => statSync(join(dir, f)).isFile()).sort();

test("the byte limit: every body counted as it comes, a declared length past what is left refused unread, a body running past it stopped", async () => {
  assert.throws(() => networkIo({ root: "." }), /needs a byte limit/u);
  const bytes = (n) => Buffer.alloc(n, 7);
  const server = await serve({
    "/small": { body: bytes(100) },
    "/big": { body: bytes(5000) },
    "/unsized": { headers: {}, body: bytes(5000), chunk: 400 },
    "/text": { headers: {}, body: bytes(5000), chunk: 400 },
    "/json": { body: Buffer.from(JSON.stringify({ a: "x".repeat(3000) })) },
    // Its declared length is the encoded size (about 30 bytes), the decoded body 600.
    "/gzip": { headers: { "content-encoding": "gzip", "content-length": String(gzipSync(bytes(600)).length) }, body: gzipSync(bytes(600)) },
    "/gzip-big": { headers: { "content-encoding": "gzip" }, body: gzipSync(bytes(50000)), chunk: 10 },
  });
  try {
    const dir = temporaryDir();
    const io = networkIo({ root: dir, maxBytes: 1000 });
    assert.equal(await io.download(server.url("/small"), join(dir, "small")), 100);
    assert.equal(readFileSync(join(dir, "small")).length, 100);
    // Declared past what is left: refused before reading; nothing written.
    await assert.rejects(io.download(server.url("/big"), join(dir, "big")), /needs 5000 bytes; this run may download 1000 bytes and has 900 left/u);
    // No length: stopped as it passes the limit; no file, and the old one kept.
    writeFileSync(join(dir, "unsized"), "the old file");
    await assert.rejects(io.download(server.url("/unsized"), join(dir, "unsized")), /passed its limit of 1000 bytes/u);
    assert.equal(readFileSync(join(dir, "unsized"), "utf8"), "the old file");
    assert.deepEqual(files(dir), ["small", "unsized"]);
    assert.ok(io.downloaded() <= 1000 + 400, `${io.downloaded()} bytes counted`);
    // Text and JSON bodies are counted the same way.
    const text = networkIo({ root: dir, maxBytes: 1000 });
    await assert.rejects(text.getText(server.url("/text")), /passed its limit of 1000 bytes/u);
    assert.ok(text.downloaded() <= 1000 + 400);
    await assert.rejects(networkIo({ root: dir, maxBytes: 1000 }).getJson(server.url("/json")), /needs 30\d\d bytes/u);
    // A gzip body: its decoded bytes are counted (the declared length is the encoded size).
    const zipped = networkIo({ root: dir, maxBytes: 1000 });
    assert.equal(await zipped.download(server.url("/gzip"), join(dir, "gzip")), 600);
    await assert.rejects(networkIo({ root: dir, maxBytes: 1000 }).download(server.url("/gzip-big"), join(dir, "gzip-big")), /passed its limit/u);
    // Setting aside more than is left is refused.
    assert.throws(() => networkIo({ root: dir, maxBytes: 1000 }).reserve(5000, "the nodes"), /the nodes need 5000 bytes/u);
    await assert.rejects(io.download(server.url("/missing"), join(dir, "missing")), /HTTP 404/u);
  } finally {
    await server.close();
  }
});

test("reserved downloads: each brings no more than its own share, parallel ones see each other's bytes", async () => {
  const bytes = (n) => Buffer.alloc(n, 9);
  const routes = {};
  for (let k = 0; k < 8; k += 1) {
    routes[`/honest${k}`] = { body: bytes(100) };
    routes[`/declares-more${k}`] = { body: bytes(800) };
    routes[`/unsized${k}`] = { headers: {}, body: bytes(900), chunk: 50 };
  }
  const server = await serve(routes);
  try {
    const dir = temporaryDir();
    // Eight honest nodes of 100 bytes each within a 1000-byte run.
    const io = networkIo({ root: dir, maxBytes: 1000 });
    io.reserve(800, "the nodes");
    await Promise.all(Array.from({ length: 8 }, (_, k) => io.download(server.url(`/honest${k}`), join(dir, `h${k}`), { expect: 100 })));
    assert.equal(io.downloaded(), 800);
    // A node declaring more than its share is refused before its body is read.
    const more = networkIo({ root: dir, maxBytes: 1000 });
    more.reserve(800, "the nodes");
    const results = await Promise.allSettled(Array.from({ length: 8 }, (_, k) => more.download(server.url(`/declares-more${k}`), join(dir, `m${k}`), { expect: 100 })));
    assert.ok(results.every((r) => r.status === "rejected" && /800 bytes declared, 100 were set aside/u.test(r.reason.message)));
    assert.equal(more.downloaded(), 0);
    // Bodies without a length, each larger than its share, in parallel: each is stopped at its share, the run within its limit.
    const unsized = networkIo({ root: dir, maxBytes: 1000 });
    unsized.reserve(800, "the nodes");
    const stopped = await Promise.allSettled(Array.from({ length: 8 }, (_, k) => unsized.download(server.url(`/unsized${k}`), join(dir, `u${k}`), { expect: 100 })));
    assert.ok(stopped.every((r) => r.status === "rejected"));
    assert.ok(unsized.downloaded() <= 1000, `${unsized.downloaded()} bytes counted through a 1000-byte limit`);
    // A download expecting more than is set aside is refused.
    await assert.rejects(networkIo({ root: dir, maxBytes: 1000 }).download(server.url("/honest0"), join(dir, "x"), { expect: 100 }), /more than set aside/u);
    assert.ok(!files(dir).some((f) => f.startsWith("m") || f.startsWith("u") || f.endsWith(".part") || f === "x"));
  } finally {
    await server.close();
  }
});

test("a download is checked as .part and takes its name only when the check passes", async () => {
  const server = await serve({ "/error": { body: Buffer.from('{"error":{"code":500,"message":"Error exporting image"}}') } });
  try {
    const dir = temporaryDir();
    const path = join(dir, "terrain.tif");
    writeFileSync(path, "the good terrain");
    const io = networkIo({ root: dir, maxBytes: 1e6 });
    await assert.rejects(io.download(server.url("/error"), path, { check: () => { throw new Error("not a GeoTIFF"); } }), /not a GeoTIFF/u);
    assert.equal(readFileSync(path, "utf8"), "the good terrain");
    assert.deepEqual(files(dir), ["terrain.tif"]);
    assert.equal(stagedPath("/a/b/x.osm.pbf"), "/a/b/x.osm.part.pbf");
    assert.equal(stagedPath("/a/b/terrain.tif"), "/a/b/terrain.part.tif");
  } finally {
    await server.close();
  }
});

// The map snapshot (docs/FETCH.md, The map snapshot). Geofabrik's region
// folder is the index's: the dated files lie beside its "-latest" file.
test("the region file: the recorded snapshot by its MD5, from the cache or beside \"-latest\", refused when Geofabrik no longer has it; the newest only when asked", async () => {
  const old = Buffer.from("the region's map data, the recorded day");
  const today = Buffer.from("the region's map data, today");
  let oldServed = old;
  let oldGone = false;
  const heads = [];
  const server = await serve({
    "/gf/r/r-latest.osm.pbf": (request) => {
      if (request.method === "HEAD") heads.push("latest");
      return request.method === "HEAD" ? { status: 302, head: { location: "/gf/r/r-261120.osm.pbf" } } : { status: 302, headers: { location: "/gf/r/r-261120.osm.pbf" }, body: Buffer.alloc(0) };
    },
    "/gf/r/r-261120.osm.pbf": { body: today },
    "/gf/r/r-261120.osm.pbf.md5": { body: Buffer.from(`${md5Of(today)}  r-261120.osm.pbf\n`) },
    "/gf/r/r-261117.osm.pbf": () => (oldGone ? null : { body: oldServed }),
    "/gf/r/r-261117.osm.pbf.md5": () => (oldGone ? null : { body: Buffer.from(`${md5Of(old)}  r-261117.osm.pbf\n`) }),
  });
  try {
    const cacheDir = temporaryDir();
    const io = networkIo({ root: cacheDir, maxBytes: 1e6 });
    const latestUrl = server.url("/gf/r/r-latest.osm.pbf");
    const pinned = { file: "r-261117.osm.pbf", md5: md5Of(old), replication_timestamp: "2026-11-17T21:24:30Z" };
    // Not cached: the recorded day's file, from beside "-latest", checked; "-latest" not asked.
    const first = await fetchRegionFile(io, { latestUrl, pinned, cacheDir });
    assert.deepEqual([first.url, first.md5, first.from_cache, first.file], [server.url("/gf/r/r-261117.osm.pbf"), md5Of(old), false, join(cacheDir, "r-261117.osm.pbf")]);
    assert.equal(readFileSync(first.file, "utf8"), old.toString());
    assert.deepEqual(heads, [], "a recorded snapshot never follows \"-latest\"");
    // Cached with the MD5: not downloaded again, its own time recorded, even once Geofabrik has dropped it.
    oldGone = true;
    utimesSync(first.file, new Date("2026-01-02T03:04:05Z"), new Date("2026-01-02T03:04:05Z"));
    const again = await fetchRegionFile(io, { latestUrl, pinned, cacheDir });
    assert.deepEqual([again.from_cache, again.downloaded_at], [true, "2026-01-02T03:04:05.000Z"]);
    assert.equal(server.gets.get("/gf/r/r-261117.osm.pbf"), 1);
    // Cached with another MD5, Geofabrik no longer has it: refused, the cached file left, nothing newer taken.
    writeFileSync(first.file, "a stale region file");
    // A file of that name with another MD5 is said to be exactly that, not "not in the cache".
    await assert.rejects(fetchRegionFile(io, { latestUrl, pinned, cacheDir }), new RegExp(`the recorded map snapshot r-261117\\.osm\\.pbf \\(MD5 [0-9a-f]{32}, 2026-11-17T21:24:30Z\\): the cache's r-261117\\.osm\\.pbf has MD5 ${md5Of(Buffer.from("a stale region file"))}, not the snapshot's, and Geofabrik no longer gives it .*HTTP 404.*--latest-snapshot`, "u"));
    assert.equal(readFileSync(first.file, "utf8"), "a stale region file");
    assert.deepEqual(heads, []);
    assert.equal(server.gets.get("/gf/r/r-261120.osm.pbf"), undefined, "the newer file is not fetched");
    // Geofabrik has a file of that name with another MD5: not the snapshot.
    oldGone = false;
    const otherMd5 = { ...pinned, md5: md5Of(Buffer.from("something else")) };
    await assert.rejects(fetchRegionFile(io, { latestUrl, pinned: otherMd5, cacheDir }), /Geofabrik's r-261117\.osm\.pbf has MD5 [0-9a-f]{32}, the place records [0-9a-f]{32}: it is not the recorded snapshot/u);
    // A download that does not match the MD5 fails, and leaves the cached file as it was.
    oldServed = Buffer.from("a file cut short");
    await assert.rejects(fetchRegionFile(io, { latestUrl, pinned, cacheDir }), /has MD5 [0-9a-f]{32}, Geofabrik says/u);
    assert.equal(readFileSync(first.file, "utf8"), "a stale region file");
    // The newest, when asked: where "-latest" leads, under its own dated name.
    const newest = await fetchRegionFile(io, { latestUrl, pinned: null, cacheDir });
    assert.deepEqual([newest.url, newest.md5, newest.from_cache, newest.file], [server.url("/gf/r/r-261120.osm.pbf"), md5Of(today), false, join(cacheDir, "r-261120.osm.pbf")]);
    assert.deepEqual(heads, ["latest"]);
    assert.deepEqual(files(cacheDir), ["r-261117.osm.pbf", "r-261120.osm.pbf"]);
  } finally {
    await server.close();
  }
});

// The command line's dry run against a server standing in for Geofabrik
// (the index read from a file names the server's URLs): it reads what it
// needs from the network, downloads nothing, and ends with a total, or
// fails without one, saying why.
// The command line (tools/lib/fetch-command.mjs) against a server standing
// in for Geofabrik and 3DEP, reached through its one seam (`network`): the
// dry run reads what it needs, downloads nothing, and ends with the bytes a
// download counts against --max-bytes, at least; a download given exactly
// that limit succeeds. A dry run that cannot size a download fails, saying
// why; a lost snapshot is refused.
test("the command line: a dry run's total is a limit the download keeps to; a failure without one; a lost snapshot refused", async t => {
  t.mock.property(process,"env",{...process.env,WK_CACHE_ROOT:temporaryDir(),WK_CACHE_REMOTE:""});
  const base = loadPlace(PLACE_PATH);
  const work = temporaryDir();
  const pbf = join(work, "region.osm.pbf");
  assert.equal(spawnSync("osmium", ["cat", join(dirname(PLACE_PATH), "place.osm"), "-o", pbf, "--overwrite", "--output-header=osmosis_replication_timestamp=2026-11-17T21:24:30Z"]).status, 0);
  const region = readFileSync(pbf);
  const terrain = terrainRequest(base, drawn(base));
  const tif = join(work, "export.tif");
  writeGeoTiff(tif, { width: terrain.width, height: terrain.height, left: terrain.bbox[0], top: terrain.bbox[3], dx: terrain.pixel_deg, dy: terrain.pixel_deg, values: new Float32Array(terrain.width * terrain.height).fill(12.5) });
  let declareSize = true;
  const dated = "/gf/test-ocean/mid-atlantic-test-261117.osm.pbf";
  const server = await serve({
    "/gf/index-v1.json": { body: readFileSync(join(dirname(PLACE_PATH), "..", "geofabrik-index.json")) },
    [dated]: (request) => (request.method === "HEAD" ? { head: declareSize ? { "content-length": String(region.length) } : {} } : { body: region }),
    [`${dated}.md5`]: { body: Buffer.from(`${md5Of(region)}  mid-atlantic-test-261117.osm.pbf\n`) },
    "/3dep/exportImage": { body: readFileSync(tif) },
    "/3dep/query": { body: Buffer.from(JSON.stringify(CATALOG)) },
  });
  try {
    const dir = temporaryDir();
    const placePath = join(dir, "place", "place.json");
    mkdirSync(dirname(placePath), { recursive: true });
    writeFileSync(placePath, JSON.stringify({ ...JSON.parse(readFileSync(PLACE_PATH, "utf8")), osm: "data/place.osm", terrain: "data/terrain.tif" }));
    const record = (md5) => writeFileSync(join(dirname(placePath), "sources.json"), JSON.stringify({ osm: { provider: "geofabrik", resolved_url: "https://example.invalid/mid-atlantic-test-261117.osm.pbf", md5, replication_timestamp: "2026-11-17T21:24:30Z" } }));
    record(md5Of(region));
    const run = async (...args) => {
      const lines = [];
      try {
        await fetchCommand([placePath, "--geofabrik", "mid-atlantic-test", "--cache", join(dir, "cache"), ...args], { root: dir, network: (options) => rerouted(networkIo(options), server), log: (line) => lines.push(line) });
        return { ok: true, lines };
      } catch (error) {
        return { ok: false, lines, error: error.message };
      }
    };
    // The region file not in hand: the terrain's area (its buildings are
    // the extract's) is not known, so neither is the total.
    const blind = await run("--dry-run");
    assert.ok(!blind.ok);
    assert.match(blind.error, /the dry run has no byte total:\n.*final terrain extent.*mid-atlantic-test-261117\.osm\.pbf/u);
    assert.equal(server.gets.get(dated), undefined, "the region file is not downloaded");
    assert.deepEqual(files(dir).filter((f) => !f.startsWith("place/place.json") && !f.startsWith("place/sources.json")), [], "a dry run leaves nothing");
    // The region file in the cache: a total.
    mkdirSync(join(dir, "cache"), { recursive: true });
    writeFileSync(join(dir, "cache", "mid-atlantic-test-261117.osm.pbf"), region);
    const dry = await run("--dry-run");
    assert.ok(dry.ok, dry.error);
    const total = Number(/^the dry run's total: (\d+) bytes against --max-bytes, an upper bound: /u.exec(dry.lines.at(-1))?.[1]);
    const index = readFileSync(join(dirname(PLACE_PATH), "..", "geofabrik-index.json")).length;
    // The catalog's answer (the survey lock) is read and counted too.
    assert.equal(total, exportTiffBound(terrain.width, terrain.height) + index + JSON.stringify(CATALOG).length, dry.lines.at(-1));
    assert.deepEqual(files(dir).filter((f) => !f.startsWith("place/place.json") && !f.startsWith("place/sources.json") && !f.startsWith("cache/")), [], "a dry run leaves nothing");
    // A download given exactly the dry run's total succeeds, and counts no
    // more. A backup that cannot be written is said, with the files kept.
    const backup = temporaryDir();
    writeFileSync(join(backup, "geofabrik"), "a file where the folder goes");
    process.env.WK_INPUTS_REMOTE = backup;
    const unsaved = await run("--download", "--max-bytes", String(total));
    assert.match(unsaved.error ?? "", /files are saved here, but backing them up \(WK_INPUTS_REMOTE\) failed/u);
    assert.ok(existsSync(join(dirname(placePath), "data/terrain.tif")));
    rmSync(join(backup, "geofabrik"));
    const real = await run("--download", "--max-bytes", String(total));
    process.env.WK_INPUTS_REMOTE = "";
    assert.ok(real.ok, real.error);
    // The backup holds the regional map and every pinned file, and nothing else.
    const lock = JSON.parse(readFileSync(join(dirname(placePath), "downloads.lock.json"), "utf8"));
    assert.deepEqual(files(backup), ["geofabrik/mid-atlantic-test-261117.osm.pbf", ...new Set(Object.values(lock.files).map((hash) => `objects/${hash}`))].sort());
    assert.deepEqual(readFileSync(join(backup, "geofabrik/mid-atlantic-test-261117.osm.pbf")), region);
    assert.ok(existsSync(join(dirname(placePath),"downloads.lock.json")));
    assert.ok(existsSync(join(dirname(placePath),"data/terrain.tif")));
    const got = Number(/^downloaded (\d+) bytes of the (\d+)/u.exec(real.lines.at(-1))?.[1]);
    assert.ok(got <= total && got >= readFileSync(tif).length + index, `${got} of ${total}`);
    // The server declares no size: no total, a failure that says why.
    rmSync(join(dir, "cache"), { recursive: true });
    declareSize = false;
    const unsized = await run("--dry-run");
    assert.ok(!unsized.ok);
    assert.match(unsized.error, /the dry run has no byte total:\n.*final terrain extent.*\n1 of 2 downloads of unknown size \(e\.g\. .*mid-atlantic-test-261117\.osm\.pbf\)/u);
    assert.ok(!unsized.lines.some((line) => line.startsWith("the dry run's total")));
    // A snapshot Geofabrik does not have (404): refused, naming it.
    record(md5Of(Buffer.from("another day")));
    server.routes[`${dated}.md5`] = null;
    const lost = await run("--dry-run");
    assert.ok(!lost.ok);
    assert.match(lost.error, /the recorded map snapshot mid-atlantic-test-261117\.osm\.pbf .* Geofabrik no longer gives it .*HTTP 404.*--latest-snapshot/u);
  } finally {
    await server.close();
  }
});

// Geofabrik answering that the dated file is gone (404, 410) is the one
// "no longer gives it"; any other failure is reported as itself and never
// suggests taking a newer snapshot. A file under the old cache naming is
// never taken, only named, with the rename that would make it the snapshot.
test("the region file: only 404 or 410 is \"no longer given\"; other failures are themselves; old cache names are named, not used", async () => {
  const old = Buffer.from("the region's map data, the recorded day");
  let md5Route = null;
  const server = await serve({
    "/gf/r/r-261117.osm.pbf": { body: old },
    "/gf/r/r-261117.osm.pbf.md5": () => md5Route,
  });
  try {
    const cacheDir = temporaryDir();
    const io = networkIo({ root: cacheDir, maxBytes: 1e6 });
    const latestUrl = server.url("/gf/r/r-latest.osm.pbf");
    const pinned = { file: "r-261117.osm.pbf", md5: md5Of(old), replication_timestamp: "2026-11-17T21:24:30Z" };
    for (const status of [404, 410]) {
      md5Route = { status, body: Buffer.alloc(0) };
      await assert.rejects(fetchRegionFile(io, { latestUrl, pinned, cacheDir }), new RegExp(`Geofabrik no longer gives it .*HTTP ${status}.*--latest-snapshot`, "u"));
    }
    // Anything else is itself: a server error, a refusal, a busy reply or a cut connection
    // (the last two asked again, here without waiting), never "no longer gives it".
    const quick = networkIo({ root: cacheDir, maxBytes: 1e6, retryWaits: [0, 0, 0] });
    for (const [route, why] of [
      [{ status: 500, body: Buffer.from("down for a moment") }, /\(GET .* failed: HTTP 500\)/u],
      [{ status: 403, body: Buffer.from("forbidden") }, /\(GET .* failed: HTTP 403\)/u],
      [{ status: 429, body: Buffer.from("slow down") }, /\(GET .* failed: HTTP 429 \(asked 4 times\)\)/u],
      [{ reset: true }, /\(GET .* failed: .* \(asked 4 times\)\)/u],
    ]) {
      md5Route = route;
      await assert.rejects(fetchRegionFile(quick, { latestUrl, pinned, cacheDir }), (error) => {
        assert.match(error.message, /the \.md5 of the recorded map snapshot r-261117\.osm\.pbf could not be read/u);
        assert.match(error.message, why);
        assert.match(error.message, /; r-261117\.osm\.pbf is not in the cache$/u);
        assert.doesNotMatch(error.message, /no longer gives it|--latest-snapshot/u);
        return true;
      }, JSON.stringify(route.status ?? "reset"));
    }
    // The right bytes under the old naming: not used; the refusal names the file and the rename.
    writeFileSync(join(cacheDir, "test-ocean_r-latest.osm.pbf"), old);
    md5Route = { status: 404, body: Buffer.alloc(0) };
    await assert.rejects(fetchRegionFile(io, { latestUrl, pinned, cacheDir }), /the cache holds test-ocean_r-latest\.osm\.pbf under the old naming: if one is this snapshot \(MD5 [0-9a-f]{32}\), rename it to r-261117\.osm\.pbf\. A newer snapshot/u);
    // Where the dated file can be had, the download says the same before it downloads.
    md5Route = { body: Buffer.from(`${md5Of(old)}  r-261117.osm.pbf\n`) };
    const notes = [];
    const got = await fetchRegionFile({ ...io, note: (text) => notes.push(text) }, { latestUrl, pinned, cacheDir });
    assert.equal(got.from_cache, false);
    assert.deepEqual(notes, ["r-261117.osm.pbf is not in the cache; the cache holds test-ocean_r-latest.osm.pbf under the old naming: if one is this snapshot (MD5 " + md5Of(old) + "), rename it to r-261117.osm.pbf"]);
    // Renamed, it is the snapshot.
    rmSync(got.file);
    renameSync(join(cacheDir, "test-ocean_r-latest.osm.pbf"), join(cacheDir, "r-261117.osm.pbf"));
    md5Route = null;
    assert.equal((await fetchRegionFile(io, { latestUrl, pinned, cacheDir })).from_cache, true);
  } finally {
    await server.close();
  }
});

// A snapshot Geofabrik removed comes from the inputs backup when one is set
// and holds it: by the recorded MD5, under the byte limit, planned by a dry run.
test("the region file: one Geofabrik no longer gives is taken from the inputs backup, checked and counted", async () => {
  const old = Buffer.from("the region's map data, the recorded day");
  const name = "r-261117.osm.pbf";
  const server = await serve({});
  const backup = temporaryDir();
  process.env.WK_INPUTS_REMOTE = backup;
  try {
    const cacheDir = temporaryDir();
    const pinned = { file: name, md5: md5Of(old), replication_timestamp: "2026-11-17T21:24:30Z" };
    const fetch = (io) => fetchRegionFile({ ...io, note: quiet }, { latestUrl: server.url("/gf/r/r-latest.osm.pbf"), pinned, cacheDir });
    const real = (maxBytes) => networkIo({ root: cacheDir, maxBytes });
    // A backup without the map (empty, or holding another day's) is named in the refusal.
    const without = /Geofabrik no longer gives it .*, and the inputs backup \(WK_INPUTS_REMOTE\) does not hold it/u;
    await assert.rejects(fetch(real(1e6)), without);
    mkdirSync(join(backup, "geofabrik"));
    writeFileSync(join(backup, "geofabrik", "r-261118.osm.pbf"), "another day");
    await assert.rejects(fetch(real(1e6)), without);
    // Other bytes under its name are refused, and leave nothing.
    const held = join(backup, "geofabrik", name);
    writeFileSync(held, "other bytes");
    await assert.rejects(fetch(real(1e6)), /the inputs backup's r-261117\.osm\.pbf has MD5 [0-9a-f]{32}, the place records/u);
    writeFileSync(held, old);
    utimesSync(held, new Date("2026-11-18T09:00:00Z"), new Date("2026-11-18T09:00:00Z"));
    await assert.rejects(fetch(real(old.length - 1)), /stopped before downloading it/u);
    assert.deepEqual(files(cacheDir), []);
    const dry = dryRunIo({ root: cacheDir, meta: networkIo({ root: cacheDir, maxBytes: 1e6 }), log: quiet });
    assert.equal((await fetch(dry)).in_hand, false);
    assert.equal(dry.plan().downloads, old.length);
    assert.deepEqual(files(cacheDir), []);
    const io = real(old.length);
    const got = await fetch(io);
    assert.deepEqual(readFileSync(join(cacheDir, name)), old);
    assert.deepEqual([got.md5, got.bytes, got.from_cache, got.downloaded_at], [pinned.md5, old.length, true, "2026-11-18T09:00:00.000Z"]);
    assert.equal(io.downloaded(), old.length);
    // A backup that cannot be read is said, not taken for an empty one.
    rmSync(join(cacheDir, name));
    process.env.WK_INPUTS_REMOTE = "no-such-remote:bucket";
    await assert.rejects(fetch(real(1e6)), /the inputs backup \(WK_INPUTS_REMOTE\) could not be read/u);
  } finally {
    process.env.WK_INPUTS_REMOTE = "";
    await server.close();
  }
});

// The newest snapshot is kept under the name the dated-name rule allows,
// the same rule a later fetch of the recorded snapshot applies: a redirect
// to a name with a query, or to a folder, is refused before anything is
// written, never kept under a name taken from the query.
test("the newest snapshot: what \"-latest\" leads to must be a dated file name, by the pinned path's own rule", async () => {
  const body = Buffer.from("the newest map");
  let target = "/gf/r/r-261120.osm.pbf";
  const server = await serve({
    "/gf/r/r-latest.osm.pbf": (request) => (request.method === "HEAD" ? { status: 302, head: { location: target } } : { status: 302, headers: { location: target }, body: Buffer.alloc(0) }),
    "/gf/r/r-261120.osm.pbf": { body },
    "/gf/r/r-261120.osm.pbf.md5": { body: Buffer.from(`${md5Of(body)}  r-261120.osm.pbf\n`) },
    "/gf/r/x.osm.pbf": { body },
    "/gf/r/x.osm.pbf.md5": { body: Buffer.from(`${md5Of(body)}  x\n`) },
    "/gf/r/": { body },
  });
  try {
    const cacheDir = temporaryDir();
    const io = networkIo({ root: cacheDir, maxBytes: 1e6 });
    const latestUrl = server.url("/gf/r/r-latest.osm.pbf");
    for (const bad of ["/gf/r/x.osm.pbf?a=/../../escaped.osm.pbf", "/gf/r/x.osm.pbf?a=/..", "/gf/r/x.osm.pbf?a=/.", "/gf/r/"]) {
      target = bad;
      await assert.rejects(fetchRegionFile(io, { latestUrl, pinned: null, cacheDir }), /names no dated region file/u, bad);
    }
    assert.deepEqual(files(cacheDir), [], "nothing written");
    assert.deepEqual(readdirSync(dirname(cacheDir)).filter((f) => f.startsWith("escaped")), []);
    target = "/gf/r/r-261120.osm.pbf";
    const got = await fetchRegionFile(io, { latestUrl, pinned: null, cacheDir });
    assert.equal(got.file, join(cacheDir, "r-261120.osm.pbf"));
    // What it recorded, a later pinned fetch accepts.
    assert.deepEqual(recordedSnapshot({ osm: { provider: "geofabrik", resolved_url: got.url, md5: got.md5, replication_timestamp: "2026-11-20T21:00:00Z" } }), { file: "r-261120.osm.pbf", md5: md5Of(body), replication_timestamp: "2026-11-20T21:00:00Z" });
  } finally {
    await server.close();
  }
});

// The terrain bound (exportTiffBound) against the service's own layout,
// measured on two real exports (2026-11-18): 128-pixel tiles, a file of
// ceil(w/128) · ceil(h/128) · 65536 bytes and a header of 806 bytes plus 8
// per tile (1014 bytes for 26 tiles, 2886 for 260). Each export here is a
// valid GeoTIFF padded to exactly that size, at awkward sizes and one in
// bands: the dry run's total is never below it, and a download whose
// --max-bytes is that total takes it.
const serviceExportBytes = (width, height) => {
  const tiles = Math.ceil(width / 128) * Math.ceil(height / 128);
  return tiles * 65536 + 806 + 8 * tiles;
};
test("the terrain bound holds for exports laid out as the service lays them out, and a download kept to it succeeds", async () => {
  const dir = temporaryDir();
  const pixel = 1e-5;
  const exportOf = (width, rows, top, path) => {
    writeGeoTiff(path, { width, height: rows, left: 0, top, dx: pixel, dy: pixel, values: new Float32Array(width * rows).fill(12.5) });
    const bytes = readFileSync(path);
    const size = serviceExportBytes(width, rows);
    assert.ok(bytes.length <= size, `a ${width} × ${rows} stand-in fits the service's size`);
    return Buffer.concat([bytes, Buffer.alloc(size - bytes.length)]);
  };
  const cases = [[1, 1], [128, 128], [129, 129], [255, 255], [256, 256], [257, 257], [512, 1], [1, 512], [3000, 2], [512, 512]];
  const requests = cases.map(([width, height]) => ({ width, height, bands: [[0, height]] }));
  requests.push({ width: 300, height: 300, bands: [[0, 150], [149, 151]] }); // in pieces: two exports sharing a row
  for (const { width, height, bands } of requests) {
    const top = height * pixel;
    const routes = {};
    const request = {
      width, height, pixel_deg: pixel, url: null, bbox: [0, 0, width * pixel, top],
      pieces: bands.map(([row, rows], k) => {
        routes[`/band${k}`] = { body: exportOf(width, rows, top - row * pixel, join(dir, `band-${width}-${height}-${k}.tif`)) };
        return { row, col: 0, width, height: rows, url: null, bbox: [0, top - (row + rows) * pixel, width * pixel, top - row * pixel] };
      }),
    };
    if (bands.length === 1) routes["/whole"] = routes["/band0"];
    const server = await serve(routes);
    try {
      request.url = server.url("/whole");
      request.pieces.forEach((piece, k) => { piece.url = server.url(`/band${k}`); });
      const real = Object.values(bands.length === 1 ? { a: routes["/whole"] } : { a: routes["/band0"], b: routes["/band1"] }).reduce((n, route) => n + route.body.length, 0);
      const dry = dryRunIo({ root: dir, meta: fakeMeta(), log: () => {} });
      await fetchTerrain(dry, request, join(dir, `dry-${width}-${height}.tif`), { piecesDir: join(dir, "dry-pieces") });
      const total = dry.plan().bytes;
      assert.ok(total >= real, `${width} × ${height}${bands.length > 1 ? " in bands" : ""}: the dry run's total ${total} is at least the service's ${real} bytes`);
      const io = networkIo({ root: dir, maxBytes: total });
      const got = await fetchTerrain(io, request, join(dir, `got-${width}-${height}.tif`), { piecesDir: join(dir, `pieces-${width}-${height}`) });
      assert.equal(io.downloaded(), real, `${width} × ${height}: downloaded within --max-bytes ${total}`);
      assert.ok(existsSync(got.staged));
    } finally {
      await server.close();
    }
  }
});

// A square-pixel raster cut from the synthetic terrain, as TIFF bytes per
// row range (a band), and the request that asks for it.
function rasterBands(dir, rangesOf) {
  const grid = readTerrainGrid(syntheticPlace(dir).terrain);
  const ranges = rangesOf(grid.height);
  const pixel = grid.dx;
  const cut = ([row, height], { shift = 0, hole = null } = {}) => {
    const values = new Float32Array(grid.width * height);
    for (let r = 0; r < height; r += 1) for (let c = 0; c < grid.width; c += 1) values[r * grid.width + c] = hole && hole[0] === r && hole[1] === c ? NO_DATA : (grid.value(c, row + r) ?? NO_DATA);
    const path = join(dir, `cut-${row}-${height}-${shift}-${hole}.tif`);
    writeGeoTiff(path, { width: grid.width, height, left: grid.left + shift * pixel, top: grid.top - row * pixel, dx: pixel, dy: pixel, values });
    return readFileSync(path);
  };
  const terrain = (url) => ({
    width: grid.width, height: grid.height, pixel_deg: pixel, url: url("/whole"),
    bbox: [grid.left, grid.top - grid.height * pixel, grid.left + grid.width * pixel, grid.top],
    pieces: ranges.map(([row, height], k) => ({ row, col: 0, width: grid.width, height, url: url(`/band${k}`), bbox: [grid.left, grid.top - (row + height) * pixel, grid.left + grid.width * pixel, grid.top - row * pixel] })),
  });
  return { grid, cut, terrain };
}

test("the terrain: each export and the joined raster checked before they are kept; a failed export keeps nothing", async () => {
  const dir = temporaryDir();
  const { grid, cut, terrain } = rasterBands(dir, (height) => [[0, 40], [39, 50], [88, height - 88]]);
  const routes = {};
  const server = await serve(routes);
  try {
    const t = terrain(server.url);
    const bands = t.pieces.map((piece) => cut([piece.row, piece.height]));
    Object.assign(routes, { "/whole": { body: cut([0, grid.height]) }, ...Object.fromEntries(bands.map((body, k) => [`/band${k}`, { body }])) });
    const io = networkIo({ root: dir, maxBytes: 1e8 });
    const final = join(dir, "place", "terrain.tif");
    // One export.
    const one = await fetchTerrain(io, { ...t, pieces: [{ row: 0, col: 0, width: t.width, height: t.height, url: t.url, bbox: t.bbox }] }, final, { piecesDir: join(dir, "place", "pieces") });
    assert.equal(one.staged, stagedPath(final));
    assert.ok(existsSync(one.staged) && !existsSync(final), "staged, not yet in place");
    assert.equal(one.bytes, statSync(one.staged).size, "the size recorded is the file's");
    // Bands, joined and checked.
    const notes = [];
    io.note = text => notes.push(text);
    const banded = await fetchTerrain(io, t, final, { piecesDir: join(dir, "place", "pieces") });
    assert.deepEqual(notes.filter(line => line.startsWith("terrain piece ")).map(line => line.split(" (")[0]),
      ["terrain piece 1 of 3", "terrain piece 2 of 3", "terrain piece 3 of 3"]);
    assert.match(notes.at(-1), /shared pixels: \d+ compared/);
    assert.equal(banded.seams.length, 2);
    // The size recorded (sources.json terrain.bytes, which builds check the
    // file against) is the joined file's, not the pieces' downloads.
    assert.equal(banded.bytes, statSync(banded.staged).size, "the size recorded is the joined file's");
    // The pieces stay until the caller has the whole fetch in place: a fetch given again asks for none of them, and for those of a changed request only.
    const kept = readdirSync(join(dir, "place", "pieces")).map((name) => join(dir, "place", "pieces", name));
    assert.equal(kept.length, 3);
    const asks = () => [...server.gets.values()].reduce((sum, n) => sum + n, 0), asked = asks();
    assert.deepEqual((await fetchTerrain(io, t, final, { piecesDir: join(dir, "place", "pieces") })).seams, banded.seams);
    assert.equal(asks(), asked, "nothing asked for again");
    // One whose contents never reached the disk is asked for again.
    writeFileSync(kept[0], "");
    assert.deepEqual((await fetchTerrain(io, t, final, { piecesDir: join(dir, "place", "pieces") })).seams, banded.seams);
    assert.equal(asks(), asked + 1);
    io.discard(join(dir, "place", "pieces"));
    const joined = readTerrainGrid(banded.staged);
    for (let r = 0; r < grid.height; r += 9) for (let c = 0; c < grid.width; c += 7) assert.equal(joined.value(c, r), grid.value(c, r));
    // An error page for the one export: refused, nothing staged.
    io.discard(one.staged);
    routes["/whole"] = { body: Buffer.from('{"error":{"code":500,"message":"Error exporting image"}}') };
    await assert.rejects(fetchTerrain(io, { ...t, pieces: [{ row: 0, col: 0, width: t.width, height: t.height, url: t.url, bbox: t.bbox }] }, final, { piecesDir: join(dir, "place", "pieces") }), /not a readable GeoTIFF/u);
    assert.ok(!existsSync(stagedPath(final)) && !existsSync(`${stagedPath(final)}.part`));
    // A band one pixel off its place: its own check stops the fetch.
    routes["/band1"] = { body: cut([t.pieces[1].row, t.pieces[1].height], { shift: 1 }) };
    io.discard(banded.staged);
    await assert.rejects(fetchTerrain(io, t, final, { piecesDir: join(dir, "place", "pieces") }), /terrain piece 2 of 3 \(rows 39 to 88, columns 0 to \d+\): .*piece-39-0\.tif\.part: the terrain export's corner lies 1\.000 px/u);
    assert.ok(!existsSync(stagedPath(final)));
    assert.equal(readdirSync(join(dir, "place", "pieces")).length, 1, "the piece before it is kept, the refused one is not");
  } finally {
    await server.close();
  }
});

// A fake 3DEP export service over one synthetic surface on the whole
// request's grid (t: a terrain request): each answer is cut from it by the
// rows and columns its bbox and size ask for; an export larger than
// `limits` either way is refused with HTTP 500, as the service refuses.
// `fail(row, col, n)`: a status to answer the n-th ask of that piece with
// instead (a busy reply), or null. The surface has no data south-east of a
// diagonal (`noDataBeyond`, row + column): asked with noData=-999999 the
// service writes that value there and declares it; asked without, it
// writes 0.0 and declares nothing, as the 3DEP service does (2026-11-26).
async function fakeExportService(dir, t, { side = MAX_IMAGE_PX, pixels = MAX_EXPORT_PIXELS, fail = () => null, noDataBeyond = Infinity } = {}) {
  const whole = new Float32Array(t.width * t.height);
  for (let r = 0; r < t.height; r += 1) for (let c = 0; c < t.width; c += 1) whole[r * t.width + c] = r + c > noDataBeyond ? NO_DATA : 10 + 0.001 * c + 0.0037 * r + Math.sin(c * 0.013) * Math.cos(r * 0.007);
  const asked = [];
  const server = await serve({
    "/3dep/exportImage": (request) => {
      const query = new URL(request.url, "http://x").searchParams;
      const [w, h] = query.get("size").split(",").map(Number);
      const [west, , , north] = query.get("bbox").split(",").map(Number);
      const [row, col] = [Math.round((t.bbox[3] - north) / t.pixel_deg), Math.round((west - t.bbox[0]) / t.pixel_deg)];
      asked.push([row, col, w, h]);
      const status = fail(row, col, asked.filter(([r, c]) => r === row && c === col).length);
      if (status) return { status, body: Buffer.from("busy") };
      if (w > side || h > side || w * h > pixels) return { status: 500, body: Buffer.from('{"error":{"code":500,"message":"Error exporting image"}}') };
      const values = new Float32Array(w * h);
      for (let r = 0; r < h; r += 1) values.set(whole.subarray((row + r) * t.width + col, (row + r) * t.width + col + w), r * w);
      const declared = query.get("noData") === String(NO_DATA);
      if (!declared) values.forEach((v, k) => { if (v === NO_DATA) values[k] = 0; });
      const path = join(dir, `answer-${row}-${col}.tif`);
      writeGeoTiff(path, { width: w, height: h, left: west, top: north, dx: t.pixel_deg, dy: t.pixel_deg, values }, { noData: declared ? NO_DATA : null });
      return { body: readFileSync(path) };
    },
  });
  const urlOf = (request) => request.url.replace("https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer", server.url("/3dep"));
  return { whole, asked, server, urlOf };
}
// Every pixel of a joined raster against the surface read whole.
const differingPixels = (path, t, whole) => {
  const joined = readTerrainGrid(path);
  assert.deepEqual([joined.width, joined.height], [t.width, t.height]);
  let differing = 0;
  for (let r = 0; r < t.height; r += 1) for (let c = 0; c < t.width; c += 1) if (joined.value(c, r) !== (whole[r * t.width + c] === NO_DATA ? null : whole[r * t.width + c])) differing += 1;
  return differing;
};

// A place taller than the service's 8000 px a side and narrower: its
// export comes in full-width pieces of rows (one column), each within the
// service's limits, and the joined raster is the surface read whole.
test("a place taller than the service's 8000 px and narrower is fetched in pieces of rows, the joined raster the surface read whole", async () => {
  const dir = temporaryDir();
  const base = loadPlace(PLACE_PATH);
  // A long thin place on a coarse grid, its pixels 1/3 arc-second: about
  // 110 × 8700 px. So narrow that the pixel count alone would ask for one
  // piece of every row: each piece's height is held to the service's side too.
  const tall = { ...base, origin: { lon: 20.001, lat: 70.4 }, clip_polygon: [[20.0005, 70.0005], [20.002, 70.0005], [20.002, 70.8005], [20.0005, 70.8005]], terrain_grid_m: 50, chunk_size_m: 100 };
  const t = terrainRequest(tall, []);
  assert.ok(t.height > MAX_IMAGE_PX && t.width < MAX_IMAGE_PX, `${t.width} × ${t.height} px`);
  assert.ok(t.pieces.length > 1 && t.pieces.every((piece) => piece.col === 0 && piece.width === t.width && piece.height <= MAX_IMAGE_PX && piece.height * t.width <= MAX_EXPORT_PIXELS));
  const { whole, asked, server, urlOf } = await fakeExportService(dir, t);
  try {
    const got = await fetchTerrain(networkIo({ root: dir, maxBytes: 1e9 }), t, join(dir, "place", "terrain.tif"), { urlOf, piecesDir: join(dir, "place", "pieces") });
    assert.deepEqual(asked, t.pieces.map((piece) => [piece.row, 0, t.width, piece.height]), "each piece asked once, as planned");
    assert.ok(t.pieces.every((piece) => piece.url.includes(`&noData=${NO_DATA}&`)) && t.url.includes(`&noData=${NO_DATA}&`), "every request asks for the no-data value");
    assert.equal(differingPixels(got.staged, t, whole), 0, "the joined raster is the surface read whole, every pixel");
    assert.ok(got.seams.every((seam) => seam.max_difference_m === 0 && seam.missing_mismatch === 0));
  } finally {
    await server.close();
  }
});

// A place wider than the service's 8000 px and low: terrainRequest's own
// pieces, two columns at the service's real limits (no piece made here),
// fetched from the fake service by the bbox each asks for and joined: the
// surface read whole, across the column seam.
test("a place wider than the service's 8000 px is fetched in columns as terrainRequest plans them, the joined raster the surface read whole", async () => {
  const dir = temporaryDir();
  const base = loadPlace(PLACE_PATH);
  // A long low place on a coarse grid, its pixels 1/3 arc-second: about 8700 × 70 px.
  const wide = { ...base, origin: { lon: 20.4, lat: 70.001 }, clip_polygon: [[20.0005, 70.0005], [20.8005, 70.0005], [20.8005, 70.002], [20.0005, 70.002]], terrain_grid_m: 50, chunk_size_m: 100 };
  const t = terrainRequest(wide, []);
  assert.ok(t.width > MAX_IMAGE_PX && new Set(t.pieces.map((p) => p.col)).size === 2, `${t.width} × ${t.height} px in ${t.pieces.length} pieces`);
  const { whole, asked, server, urlOf } = await fakeExportService(dir, t, { noDataBeyond: t.width - 40 });
  try {
    const got = await fetchTerrain(networkIo({ root: dir, maxBytes: 1e9 }), t, join(dir, "place", "terrain.tif"), { urlOf, piecesDir: join(dir, "place", "pieces") });
    assert.deepEqual(asked, t.pieces.map((p) => [p.row, p.col, p.width, p.height]), "each piece asked once, at its own rows and columns");
    assert.equal(differingPixels(got.staged, t, whole), 0, "the joined raster is the surface read whole, every pixel");
    assert.ok(got.seams.length === 1 && got.seams[0].compared > 0 && got.seams[0].max_difference_m === 0);
  } finally {
    await server.close();
  }
});

// Wider and taller than the service takes (here its limits made small, so
// the surface is small): 3 columns × 2 rows of pieces, joined across both
// kinds of seam, the joined raster the surface read whole. A piece the
// service is busy for is asked again; one that keeps failing stops the
// fetch, named, and nothing is kept.
test("a place wider and taller than one request takes comes in pieces of rows and columns, joined pixel for pixel; a failing piece is asked again, then named", async () => {
  const dir = temporaryDir();
  const limits = { side: 40, pixels: 40 * 40 };
  const pixel = 1e-5;
  const t = { width: 100, height: 70, pixel_deg: pixel, bbox: [0.001, 0.002, 0.001 + 100 * pixel, 0.002 + 70 * pixel] };
  // The pieces as terrainRequest makes them (requestPieces), at small limits.
  t.pieces = requestPieces(t, limits);
  assert.deepEqual([new Set(t.pieces.map((p) => p.col)).size, new Set(t.pieces.map((p) => p.row)).size], [3, 2], "3 columns, 2 rows");
  // The fourth piece (second row, first column) busy twice, then answered.
  // No data south-east of a diagonal that crosses every seam.
  let busy = (row, col, n) => (row > 0 && col === 0 && n <= 2 ? 503 : null);
  const { whole, asked, server, urlOf } = await fakeExportService(dir, t, { ...limits, fail: (...a) => busy(...a), noDataBeyond: 110 });
  try {
    const io = networkIo({ root: dir, maxBytes: 1e8, retryWaits: [0, 0, 0] });
    const got = await fetchTerrain(io, t, join(dir, "place", "terrain.tif"), { urlOf, piecesDir: join(dir, "place", "pieces-0") });
    assert.equal(asked.filter(([row, col]) => row > 0 && col === 0).length, 3, "the busy piece asked three times");
    assert.ok(whole.some((v) => v === NO_DATA) && whole.some((v) => v !== NO_DATA));
    assert.equal(differingPixels(got.staged, t, whole), 0, "the joined raster is the surface read whole, across rows and columns, no data where it has none");
    assert.equal(got.seams.length, 5);
    assert.ok(got.seams.every((seam) => seam.compared > 0 && seam.max_difference_m === 0 && seam.missing_mismatch === 0));
    io.discard(got.staged);
    // Busy every time: asked four times, then the fetch stops, naming it.
    busy = (row, col) => (row > 0 && col === 0 ? 503 : null);
    await assert.rejects(fetchTerrain(io, t, join(dir, "place", "terrain.tif"), { urlOf, piecesDir: join(dir, "place", "pieces-1") }), /terrain piece 4 of 6 \(rows 35 to 69, columns 0 to 33\): GET .* failed: HTTP 503 \(asked 4 times\)/u);
    assert.ok(!existsSync(join(dir, "place", "pieces-2")) && !existsSync(stagedPath(join(dir, "place", "terrain.tif"))), "nothing kept");
    // Asked without noData, the service writes its no data as 0.0 and
    // declares no no-data value: the first piece is refused, named.
    busy = () => null;
    const without = (request) => urlOf(request).replace(`&noData=${NO_DATA}`, "");
    await assert.rejects(fetchTerrain(io, t, join(dir, "place", "terrain.tif"), { urlOf: without, piecesDir: join(dir, "place", "pieces-3") }), /terrain piece 1 of 6 .*: the terrain export declares no no-data value \(GDAL_NODATA absent\), -999999 was asked for/u);
  } finally {
    await server.close();
  }
});

// Web Mercator as the public EPT copies of 3DEP name it.
const WEB_MERCATOR_WKT = 'PROJCS["WGS 84 / Pseudo-Mercator",GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Mercator_1SP"],PARAMETER["central_meridian",0],PARAMETER["scale_factor",1],PARAMETER["false_easting",0],PARAMETER["false_northing",0],UNIT["metre",1],AXIS["X",EAST],AXIS["Y",NORTH],EXTENSION["PROJ4","+proj=merc +a=6378137 +b=6378137 +lat_ts=0.0 +lon_0=0.0 +x_0=0.0 +y_0=0 +k=1.0 +units=m +nadgrids=@null +wktext +no_defs"]]';

// An EPT over the synthetic place, as server routes: three nodes over the
// place (and one elsewhere), each node's body `size` bytes.
function eptRoutes(place, { prefix = "/s", size = 300, head = (body) => ({ "content-length": String(body.length), etag: `"${md5Of(body)}"` }), get = (body) => ({ "content-length": String(body.length) }), chunk, many = 0, nodeRoute = null } = {}) {
  const [cx, cy] = eptBoxOf({ bounds: [0, 0, 0, 1, 1, 1], srs: { wkt: WEB_MERCATOR_WKT } }, [place.origin.lon, place.origin.lat, place.origin.lon, place.origin.lat]);
  const ept = { bounds: [cx - 6000, cy - 6000, -1000, cx + 4000, cy + 4000, 9000], dataType: "laszip", hierarchyType: "json", points: 25, srs: { authority: "EPSG", horizontal: "3857", wkt: WEB_MERCATOR_WKT } };
  // `many` nodes more, at depth 5 straight above and below the place's middle (every height meets the area).
  const deep = Array.from({ length: many }, (_, z) => `5-${Math.floor((cx - ept.bounds[0]) / (10000 / 32))}-${Math.floor((cy - ept.bounds[1]) / (10000 / 32))}-${z}`);
  const routes = {
    [`${prefix}/ept.json`]: { body: Buffer.from(JSON.stringify(ept)) },
    [`${prefix}/ept-hierarchy/0-0-0-0.json`]: { body: Buffer.from(JSON.stringify({ "0-0-0-0": 10, "1-0-0-0": 4, "1-1-1-0": -1, ...Object.fromEntries(deep.map((key) => [key, 1])) })) },
    [`${prefix}/ept-hierarchy/1-1-1-0.json`]: { body: Buffer.from(JSON.stringify({ "1-1-1-0": 6, "2-2-2-0": 3, "2-3-3-0": 2 })) },
  };
  // Its sources: one made-up tile on NAD83(2011) over the place.
  for (const [path, body] of Object.entries(eptSourcesOf(ept, [{ name: "tile", box: [0, 1000, 2000, 3000] }]))) routes[`${prefix}/${path}`] = { body: Buffer.from(JSON.stringify(body)) };
  for (const key of ["0-0-0-0", "1-1-1-0", "2-2-2-0", ...deep]) {
    const body = Buffer.alloc(size, key.length + key.charCodeAt(2) + key.length * 7);
    routes[`${prefix}/ept-data/${key}.laz`] = nodeRoute?.(key, body) ?? { body, head: head(body), headers: get(body), chunk };
  }
  return routes;
}

test("the point cloud: nodes sized, set aside, each fetched within its share and checked; a node on disk at its size and MD5 kept", async () => {
  const place = { ...loadPlace(PLACE_PATH), osm: join(dirname(PLACE_PATH), "place.osm") };
  const terrain = terrainRequest(place, drawn(place));
  const run = async (routes, maxBytes, placeDir) => {
    const server = await serve(routes);
    try {
      const io = networkIo({ root: placeDir, maxBytes });
      // Staged and committed as fetchPlace does.
      const dir = join(placeDir, "data", "point-cloud");
      try {
        const record = await fetchPointCloud({ place, dir, stagedDir: `${dir}.part`, fromPlace: (p) => relative(placeDir, p), terrainBoxes: [terrain.bbox], eptUrl: server.url("/s/ept.json") }, io);
        io.commit(`${dir}.part`, dir);
        return { record, io, gets: server.gets };
      } catch (error) {
        io.discard(`${dir}.part`);
        throw error;
      }
    } finally {
      await server.close();
    }
  };
  const nodeDir = (placeDir) => join(placeDir, "data", "point-cloud", "ept-data");
  // All of it within the limit.
  const placeDir = temporaryDir();
  const first = await run(eptRoutes(place), 10_000, placeDir);
  assert.deepEqual([first.record.nodes, first.record.points, first.record.bytes, first.record.provider, first.record.credit], [3, 19, 900, "ept:127.0.0.1:" + new URL(first.record.ept_url).port, null]);
  assert.deepEqual(files(nodeDir(placeDir)), ["0-0-0-0.laz", "1-1-1-0.laz", "2-2-2-0.laz"]);
  // The datum its points are on, from its sources, recorded for the derive steps.
  assert.deepEqual(first.record.datum, { horizontal: "NAD83(2011)", vertical: "NAVD88", sources: 1, max_shift_m: 0 });
  // Again: every node on disk at its size and MD5 is kept, none fetched; one cut short is fetched again.
  writeFileSync(join(nodeDir(placeDir), "1-1-1-0.laz"), "cut short");
  const second = await run(eptRoutes(place), 10_000, placeDir);
  assert.deepEqual([...second.gets.keys()].filter((p) => p.includes("ept-data")), ["/s/ept-data/1-1-1-0.laz"]);
  assert.equal(statSync(join(nodeDir(placeDir), "1-1-1-0.laz")).size, 300);
  // A node of the same size but another MD5 is fetched again too.
  writeFileSync(join(nodeDir(placeDir), "2-2-2-0.laz"), Buffer.alloc(300, 1));
  const third = await run(eptRoutes(place), 10_000, placeDir);
  assert.deepEqual([...third.gets.keys()].filter((p) => p.includes("ept-data")), ["/s/ept-data/2-2-2-0.laz"]);
  // A multipart ETag cannot verify equal-sized nodes from an earlier survey.
  const multipart = (body) => ({ "content-length": String(body.length), etag: '"0123456789abcdef-2"' });
  const parts = temporaryDir();
  await run(eptRoutes(place, { head: multipart }), 10_000, parts);
  writeFileSync(join(nodeDir(parts), "0-0-0-0.laz"), "cut short");
  const refetched = await run(eptRoutes(place, { head: multipart }), 10_000, parts);
  assert.equal([...refetched.gets.keys()].filter((p) => p.includes("ept-data")).length,3);
  // The nodes together past the limit: refused before any node is fetched.
  const small = temporaryDir();
  // (The limit holds the EPT's description, hierarchy and sources' metadata, not its nodes.)
  await assert.rejects(run(eptRoutes(place, { size: 1000 }), 5500, small), /the point cloud's 3 EPT nodes need 3000 bytes/u);
  assert.ok(!existsSync(nodeDir(small)));
  // A node whose GET declares more than its HEAD size: refused unread.
  const liar = temporaryDir();
  await assert.rejects(run(eptRoutes(place, { head: () => ({ "content-length": "100" }) }), 10_000, liar), /300 bytes declared, 100 were set aside/u);
  // A node whose GET sends more than its HEAD size, without a length: stopped at its share.
  const sly = temporaryDir();
  await assert.rejects(run(eptRoutes(place, { head: () => ({ "content-length": "100" }), get: () => ({}), chunk: 50 }), 10_000, sly), /more bytes than the 100 set aside/u);
  // A node whose GET, without a length, ends short of its HEAD size (an ETag that is no MD5): its size check refuses it.
  const short = temporaryDir();
  await assert.rejects(run(eptRoutes(place, { nodeRoute: (key, body) => ({ body: body.subarray(0, 200), head: { "content-length": "300", etag: '"0123456789abcdef-2"' }, headers: {} }) }), 10_000, short), /200 bytes downloaded, the server said 300/u);
  assert.ok(!existsSync(nodeDir(short)));
  // A node of unknown size: refused before any is fetched.
  const unsized = temporaryDir();
  await assert.rejects(run(eptRoutes(place, { head: () => ({}) }), 10_000, unsized), /have no size \(no Content-Length on HEAD\)/u);
  assert.ok(!existsSync(nodeDir(unsized)));
  // A node whose MD5 is not its ETag: refused, not kept.
  const wrong = temporaryDir();
  await assert.rejects(run(eptRoutes(place, { head: (body) => ({ "content-length": String(body.length), etag: `"${"0".repeat(32)}"` }) }), 10_000, wrong), /its MD5 is not its ETag/u);
  assert.ok(!existsSync(nodeDir(wrong)) || files(nodeDir(wrong)).length === 0);
});

test("an EPT hierarchy that loops or names a stranger is refused", async () => {
  const ept = { bounds: [0, 0, 0, 100, 100, 100], dataType: "laszip", hierarchyType: "json", srs: { wkt: WEB_MERCATOR_WKT } };
  const loop = { "0-0-0-0": { "0-0-0-0": 5, "1-0-0-0": -1 }, "1-0-0-0": { "1-0-0-0": 3, "0-0-0-0": -1 } };
  await assert.rejects(planEptNodes(ept, [0, 0, 100, 100], async (key) => loop[key]), /1-0-0-0\.json names 0-0-0-0, which is not inside its node/u);
  const stranger = { "0-0-0-0": { "0-0-0-0": 5, "1-0-0-0": -1, "1-1-0-0": -1 }, "1-0-0-0": { "1-0-0-0": 3 }, "1-1-0-0": { "1-1-0-0": 3, "2-0-0-0": 1 } };
  await assert.rejects(planEptNodes(ept, [0, 0, 100, 100], async (key) => stranger[key]), /1-1-0-0\.json names 2-0-0-0, which is not inside its node/u);
});

// fetchPlace with the real io, every URL sent to the hand-made server: the
// Geofabrik index and region file, the terrain export and two EPT copies.
function rerouted(io, server) {
  const to = (url) => url.replace("https://download.geofabrik.de", server.url("/gf")).replace("https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer", server.url("/3dep"));
  return { ...io, getJson: (url) => io.getJson(to(url)), getText: (url) => io.getText(to(url)), resolve: (url) => io.resolve(to(url)), head: (url) => io.head(to(url)), download: (url, path, options) => io.download(to(url), path, options) };
}

test("a real run replaces the place's files and folder only when every step passed; a failed one leaves the old ones, its record and no staged file", async () => {
  const base = loadPlace(PLACE_PATH);
  const placeDir = temporaryDir();
  const place = { ...base, osm: join(placeDir, "data", "place.osm"), terrain: join(placeDir, "data", "terrain.tif") };
  const placePath = join(placeDir, "place.json");
  // Its buildings: the extract's, cut from the synthetic place's map.
  const terrain = terrainRequest(place, drawn(base));
  // The region file: the synthetic place's map as a .pbf.
  const work = temporaryDir();
  const pbf = join(work, "region.osm.pbf");
  assert.equal(spawnSync("osmium", ["cat", join(dirname(PLACE_PATH), "place.osm"), "-o", pbf, "--overwrite", "--output-header=osmosis_replication_timestamp=2026-11-17T21:24:30Z"]).status, 0);
  const region = readFileSync(pbf);
  // The terrain export, as asked: square pixels over the requested bbox.
  const tif = join(work, "export.tif");
  writeGeoTiff(tif, { width: terrain.width, height: terrain.height, left: terrain.bbox[0], top: terrain.bbox[3], dx: terrain.pixel_deg, dy: terrain.pixel_deg, values: new Float32Array(terrain.width * terrain.height).fill(12.5) });
  const routes = {
    "/gf/index-v1.json": { body: readFileSync(join(dirname(PLACE_PATH), "..", "geofabrik-index.json")) },
    "/gf/test-ocean/mid-atlantic-test-latest.osm.pbf": (request) => (request.method === "HEAD" ? { status: 302, head: { location: "/gf/test-ocean/mid-atlantic-test-261117.osm.pbf" } } : { status: 302, headers: { location: "/gf/test-ocean/mid-atlantic-test-261117.osm.pbf" }, body: Buffer.alloc(0) }),
    "/gf/test-ocean/mid-atlantic-test-261117.osm.pbf": { body: region },
    "/gf/test-ocean/mid-atlantic-test-261117.osm.pbf.md5": { body: Buffer.from(`${md5Of(region)}  x\n`) },
    "/3dep/exportImage": { body: readFileSync(tif) },
    "/3dep/query": { body: Buffer.from(JSON.stringify(CATALOG)) },
    ...eptRoutes(base, { prefix: "/a", many: 20 }),
    // Another copy: other node bytes, their ETags wrong, so its first node fails.
    ...eptRoutes(base, { prefix: "/b", size: 400, many: 20, head: (body) => ({ "content-length": String(body.length), etag: `"${"0".repeat(32)}"` }) }),
  };
  const server = await serve(routes);
  const all = () => files(placeDir);
  try {
    // The first run takes the newest snapshot (the place records none yet); the second the one the first recorded.
    const run = (ept, latestSnapshot = false, at = place) => fetchPlace({ root: placeDir, place: at, placePath, newPlace: null, region: "mid-atlantic-test", latestSnapshot, cacheDir: join(placeDir, "cache"), eptUrl: server.url(`${ept}/ept.json`) }, rerouted(networkIo({ root: placeDir, maxBytes: 1e8 }), server));
    // A staged folder left by an earlier, broken run holds a stray node: it is not carried over.
    mkdirSync(join(placeDir, "data", "point-cloud.part", "ept-data"), { recursive: true });
    writeFileSync(join(placeDir, "data", "point-cloud.part", "ept-data", "9-9-9-9.laz"), "a stray node");
    await assert.rejects(run("/a"), /records no map snapshot/u);
    await run("/a", true);
    const recorded = JSON.parse(readFileSync(join(placeDir, "sources.json"), "utf8")).osm;
    assert.deepEqual([recorded.url, recorded.resolved_url, recorded.md5, recorded.replication_timestamp, recorded.extract_command.split(" ").at(-1)], ["https://download.geofabrik.de/test-ocean/mid-atlantic-test-latest.osm.pbf", server.url("/gf/test-ocean/mid-atlantic-test-261117.osm.pbf"), md5Of(region), "2026-11-17T21:24:30Z", "<cache>/mid-atlantic-test-261117.osm.pbf"]);
    const good = Object.fromEntries(all().map((f) => [f, md5Of(readFileSync(join(placeDir, f)))]));
    assert.ok(good["data/place.osm"] && good["data/clip.geojson"] && good["data/terrain.tif"] && good["sources.json"] && good["data/point-cloud/nodes.json"]);
    // The extract's record names the extract by its SHA-256.
    assert.equal(JSON.parse(readFileSync(join(placeDir, "data", "clip.geojson"), "utf8")).extract_sha256, createHash("sha256").update(readFileSync(join(placeDir, "data", "place.osm"))).digest("hex"));
    assert.equal(all().filter((f) => f.includes("data/point-cloud/ept-data/")).length, 23);
    assert.ok(!all().includes("data/point-cloud/ept-data/9-9-9-9.laz"));
    assert.deepEqual(all().filter((f) => f.includes(".part") || f.includes("terrain-pieces") || f.includes(".old")), []);
    // The other copy fails on its nodes: everything stays as the good run left it, nothing staged is left;
    // the extract's clip polygon too, though this run's (with a sea area) is another.
    const { lon, lat } = place.origin;
    await assert.rejects(run("/b", false, { ...place, sea_area: [[lon, lat], [lon + 0.002, lat], [lon + 0.002, lat + 0.002], [lon, lat + 0.002]] }), /its MD5 is not its ETag/u);
    assert.deepEqual(Object.fromEntries(all().map((f) => [f, md5Of(readFileSync(join(placeDir, f)))])), good);
  } finally {
    await server.close();
  }
});

test("after a node fails no new node starts, and the fetch stops only once the running ones have ended", async () => {
  const place = { ...loadPlace(PLACE_PATH), osm: join(dirname(PLACE_PATH), "place.osm") };
  // 23 nodes; the first in order fails at once, the others come slowly.
  let first = null;
  const routes = eptRoutes(place, {
    many: 20,
    nodeRoute: (key, body) => {
      first ??= key;
      return key === first
        ? { body, head: { "content-length": String(body.length), etag: `"${"0".repeat(32)}"` } }
        : { body, head: { "content-length": String(body.length), etag: `"${md5Of(body)}"` }, chunk: 10 };
    },
  });
  const server = await serve(routes);
  try {
    const placeDir = temporaryDir();
    const dir = join(placeDir, "data", "point-cloud");
    const io = networkIo({ root: placeDir, maxBytes: 1e6 });
    let openAtStop = null;
    await assert.rejects(fetchPointCloud({ place, dir, stagedDir: `${dir}.part`, fromPlace: (p) => relative(placeDir, p), terrainBoxes: [terrainRequest(place, drawn(place)).bbox], eptUrl: server.url("/s/ept.json") }, io).finally(() => { openAtStop = server.state.open; }), /its MD5 is not its ETag/u);
    const nodeGets = [...server.gets.keys()].filter((p) => p.includes("ept-data")).length;
    assert.ok(nodeGets <= 8, `${nodeGets} nodes started; at most the 8 running when the first failed`);
    assert.ok(nodeGets > 1, "the test needs nodes running when the first fails");
    assert.equal(openAtStop, 0, "every node body had ended when the fetch stopped");
  } finally {
    await server.close();
  }
});
