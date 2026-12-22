// The fetch of a place's public inventory of structures (docs/FETCH.md, A
// public inventory of structures; tools/lib/fetch-flow.mjs
// fetchStructureInventory), against a hand-made server on 127.0.0.1 standing
// in for the publisher: a new pin only on request (--latest-inventory), the
// file checked to read in its reader's layout before it is pinned; a pinned
// file kept when on disk at its pin, else downloaded and held to the pin
// (another size refused before downloading, other bytes refused after,
// naming both); a dry run plans it at its size; sources.json and
// ATTRIBUTION.md record the URL, date, bytes, hash and licence.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { NBI_READER, NBI_SOURCE } from "../pipeline/lib/nbi.mjs";
import { dryRunIo, fetchStructureInventory, networkIo, stagedPath } from "../tools/lib/fetch-flow.mjs";
import { attribution } from "../tools/lib/fetch-plan.mjs";
import { fakeMeta } from "./fetch-fakes.mjs";
import { writeNbiFile } from "./fixtures/nbi/layout.mjs";
import { temporaryDir } from "./helpers.mjs";

const URL_ = "https://www.fhwa.dot.gov/bridge/nbi/2099/delimited/XX99.txt";
const sha = (buffer) => createHash("sha256").update(buffer).digest("hex");
const quiet = () => {};

async function publisher(body, { lastModified = "Thu, 01 Jan 2099 00:00:00 GMT" } = {}) {
  const state = { body, gets: 0 };
  const server = createServer((request, response) => {
    if (request.url !== "/XX99.txt") {
      response.statusCode = 404;
      return response.end();
    }
    response.writeHead(200, { "content-length": String(state.body.length), "last-modified": lastModified });
    if (request.method === "HEAD") return response.end();
    state.gets += 1;
    return response.end(state.body);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const local = `http://127.0.0.1:${server.address().port}/XX99.txt`;
  const to = (url) => (url === URL_ ? local : url);
  const reroute = (io) => ({ ...io, head: (url) => io.head(to(url)), download: (url, path, options) => io.download(to(url), path, options) });
  return { state, reroute, close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(done); }) };
}

function place() {
  const dir = temporaryDir();
  mkdirSync(join(dir, "data"));
  const work = temporaryDir();
  const body = readFileSync(writeNbiFile(join(work, "made-up.txt"), [{ STATE_CODE_001: "99", STRUCTURE_NUMBER_008: "1", LAT_016: "30043050", LONG_017: "040015025", STRUCTURE_LEN_MT_049: "50", DECK_WIDTH_MT_052: "9" }]));
  return { dir, body, given: { reader: NBI_READER, url: URL_, file: join(dir, "data", "XX99.txt") } };
}

test("a new pin only on request: refused without --latest-inventory, naming it; with it the file is read in its reader's layout, staged and recorded with its licence", async () => {
  const { dir, body, given } = place();
  const server = await publisher(body);
  try {
    const io = server.reroute(networkIo({ root: dir, maxBytes: 1e6 }));
    await assert.rejects(fetchStructureInventory(io, { given, placeDir: dir, pinned: null, latest: false }), /pins no structure_inventory.*--latest-inventory/u);
    assert.equal(server.state.gets, 0);
    const got = await fetchStructureInventory(io, { given, placeDir: dir, pinned: null, latest: true });
    assert.equal(got.staged, stagedPath(given.file));
    assert.ok(readFileSync(got.staged).equals(body));
    assert.ok(!existsSync(given.file), "staged, not yet in its place");
    const r = got.record;
    assert.deepEqual([r.reader, r.url, r.file, r.bytes, r.sha256, r.last_modified], [NBI_READER, URL_, "data/XX99.txt", body.length, sha(body), "Thu, 01 Jan 2099 00:00:00 GMT"]);
    assert.deepEqual([r.licence, r.credit, r.layout], [NBI_SOURCE.licence, NBI_SOURCE.credit, NBI_SOURCE.layout]);
    assert.match(r.fetched_at, /^\d{4}-\d\d-\d\dT/u);
    // ATTRIBUTION.md says who publishes it and what its pages say of its licence.
    const text = attribution({ display_name: "A made-up place" }, { inventory: r });
    assert.ok(text.includes(NBI_SOURCE.credit) && text.includes(NBI_SOURCE.licence) && text.includes(URL_), text);
    // A page that is not the layout (an error page sent with 200) is refused, nothing staged.
    server.state.body = Buffer.from("<html>SERVER ERROR</html>");
    await assert.rejects(fetchStructureInventory(server.reroute(networkIo({ root: dir, maxBytes: 1e6 })), { given, placeDir: dir, pinned: null, latest: true }), /does not read as fhwa-nbi-delimited.*column 1 is "<html>SERVER ERROR<\/html>"/u);
    assert.ok(!existsSync(`${got.staged}.part`));
  } finally {
    await server.close();
  }
});

test("a pinned file: kept when on disk at its pin; else downloaded and held to it, another size refused before downloading, other bytes after, naming both", async () => {
  const { dir, body, given } = place();
  const pinned = { reader: NBI_READER, url: URL_, file: "data/XX99.txt", bytes: body.length, sha256: sha(body), fetched_at: "2099-01-01T00:00:00.000Z" };
  const server = await publisher(body);
  try {
    const io = () => server.reroute(networkIo({ root: dir, maxBytes: 1e6 }));
    // Not on disk: downloaded, held to the pin.
    const got = await fetchStructureInventory(io(), { given, placeDir: dir, pinned, latest: false });
    assert.deepEqual([got.staged, got.record.sha256, server.state.gets], [stagedPath(given.file), pinned.sha256, 1]);
    // On disk at its pin: not downloaded again, the pin's record kept.
    writeFileSync(given.file, body);
    const kept = await fetchStructureInventory(io(), { given, placeDir: dir, pinned, latest: false });
    assert.deepEqual([kept.staged, kept.record.fetched_at, server.state.gets], [null, pinned.fetched_at, 1]);
    // On disk at the pin's size but other bytes: not kept, downloaded again and held to the pin.
    const wrong = Buffer.from(body);
    wrong[wrong.length - 3] = wrong[wrong.length - 3] === 0x39 ? 0x38 : 0x39;
    writeFileSync(given.file, wrong);
    const again = await fetchStructureInventory(io(), { given, placeDir: dir, pinned, latest: false });
    assert.deepEqual([again.staged, server.state.gets], [stagedPath(given.file), 2]);
    assert.ok(readFileSync(again.staged).equals(body));
    // The publisher's file changed size: refused before any byte is downloaded.
    writeFileSync(given.file, "an old copy, not the pinned file");
    server.state.body = Buffer.concat([body, Buffer.from("x")]);
    await assert.rejects(fetchStructureInventory(io(), { given, placeDir: dir, pinned, latest: false }), new RegExp(`is ${body.length + 1} bytes, the place's sources\\.json pins ${body.length} bytes .*only on request: --latest-inventory`, "u"));
    assert.equal(server.state.gets, 2);
    // The same size, other bytes: refused once downloaded, naming both hashes; nothing staged.
    const other = Buffer.from(body);
    other[other.length - 3] = other[other.length - 3] === 0x39 ? 0x38 : 0x39;
    server.state.body = other;
    await assert.rejects(fetchStructureInventory(io(), { given, placeDir: dir, pinned, latest: false }), new RegExp(`has SHA-256 ${sha(other)}, the place's sources\\.json pins ${pinned.sha256}`, "u"));
    assert.ok(!existsSync(stagedPath(given.file)) || readFileSync(stagedPath(given.file)).equals(body), "no file of other bytes staged");
    // A pin of another URL or file: a new pin only on request.
    await assert.rejects(fetchStructureInventory(io(), { given, placeDir: dir, pinned: { ...pinned, url: "https://www.fhwa.dot.gov/bridge/nbi/2098/delimited/XX98.txt" }, latest: false }), /pins https:\/\/www\.fhwa\.dot\.gov\/bridge\/nbi\/2098.*the place states.*--latest-inventory/u);
  } finally {
    await server.close();
  }
});

test("a dry run plans the inventory's download at the size the publisher gives, and checks it against the pin", async () => {
  const { dir, body, given } = place();
  const meta = fakeMeta({ heads: { [URL_]: { bytes: body.length, etag: null, last_modified: "Thu, 01 Jan 2099 00:00:00 GMT" } } });
  const io = dryRunIo({ root: dir, meta, log: quiet });
  const got = await fetchStructureInventory(io, { given, placeDir: dir, pinned: null, latest: true });
  assert.deepEqual(io.plan(), { bytes: body.length, downloads: body.length, read: 0, bound: false, files: 1 });
  assert.deepEqual([got.record.bytes, got.record.sha256], [body.length, null]);
  const pinned = { reader: NBI_READER, url: URL_, file: "data/XX99.txt", bytes: body.length + 5, sha256: "0".repeat(64) };
  await assert.rejects(fetchStructureInventory(dryRunIo({ root: dir, meta, log: quiet }), { given, placeDir: dir, pinned, latest: false }), /is \d+ bytes, the place's sources\.json pins \d+ bytes/u);
});
