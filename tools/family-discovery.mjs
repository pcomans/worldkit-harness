// [Building looks] Local candidate search across places using architectural descriptions.
//
//   node tools/family-discovery.mjs import <records.jsonl> [--replace]
//   node tools/family-discovery.mjs neighbors [map_id [count]] [--members <world-tree>]
//   node tools/family-discovery.mjs export
//
// See .claude/skills/family-discovery/references/index.md for the embedding profile.
// JSON Lines on stdout. This authoring index never changes the world.

import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { MEMBER_FILE, scanTree } from "../pipeline/lib/world-tree.mjs";
import { cacheRoot } from "../pipeline/lib/shared-cache.mjs";

const model = "openai/text-embedding-3-large";
const dimensions = 3072;
const profile = 2;
const filename = `family-discovery-v${profile}.sqlite`;
const fields = ["format", "version", "map_id", "snapshot", "references", "text", "model", "vector"];

function parseRecord(line) {
  const r = JSON.parse(line);
  if (r?.format !== "worldkit/family-embedding" || r.version !== profile)
    throw Error(`expected worldkit/family-embedding version ${profile}`);
  for (const k of Object.keys(r)) if (!fields.includes(k)) throw Error("unknown field " + k);
  if (typeof r.map_id !== "string" || !/^[wr][1-9]\d*$/.test(r.map_id))
    throw Error("expected an OSM way or relation map_id");
  if (typeof r.snapshot !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.snapshot))
    throw Error("expected a dated map snapshot");
  if (!Array.isArray(r.references) || !r.references.length) throw Error("missing references");
  const references = r.references.map((ref) => {
    if (
      typeof ref?.date !== "string" ||
      !/^\d{4}-(0[1-9]|1[0-2])$/.test(ref.date) ||
      typeof ref.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(ref.sha256) ||
      Object.keys(ref).length !== 2
    )
      throw Error("expected reference date YYYY-MM and sha256");
    return { date: ref.date, sha256: ref.sha256 };
  });
  if (typeof r.text !== "string" || !r.text.trim()) throw Error("missing description");
  if (r.model !== model) throw Error("incompatible model, expected " + model);
  if (!Array.isArray(r.vector) || r.vector.length !== dimensions || !r.vector.every(Number.isFinite))
    throw Error(`expected ${dimensions} finite numbers`);
  const norm = Math.hypot(...r.vector);
  if (!Number.isFinite(norm) || !norm) throw Error("invalid vector norm");
  return { ...Object.fromEntries(fields.map((k) => [k, r[k]])), references };
}

function ingest(db, path, replace) {
  const existing = db.prepare("SELECT record FROM embeddings WHERE map_id=?");
  const write = db.prepare(
    "INSERT INTO embeddings VALUES (?,?) ON CONFLICT(map_id) DO UPDATE SET record=excluded.record",
  );
  const seen = new Set();
  let changed = 0;
  const lines = readFileSync(path, "utf8").split(/\r?\n/);
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const [index, line] of lines.entries()) {
      if (!line.trim()) continue;
      try {
        const r = parseRecord(line),
          id = r.map_id;
        if (seen.has(id)) throw Error("duplicate map_id " + id);
        seen.add(id);
        const before = existing.get(id)?.record,
          after = JSON.stringify(r);
        if (before === after) continue;
        if (before && !replace)
          throw Error(id + " already indexed with different evidence or vector, use --replace to update");
        write.run(id, after);
        changed++;
      } catch (e) {
        throw Error(path + ":" + (index + 1) + ": " + e.message);
      }
    }
    if (!seen.size) throw Error(path + ": no records");
    db.exec("COMMIT");
    console.log(JSON.stringify({ records: seen.size, changed }));
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

function memberFamilies(tree) {
  const families = new Map();
  const { buildings } = scanTree(tree);
  for (const { dir, input, key } of buildings) {
    if (input !== MEMBER_FILE) continue;
    const path = join(dir, input);
    const member = JSON.parse(readFileSync(path, "utf8"));
    if (member.key.map_id !== key || !member.family?.name) throw Error(path + ": invalid family membership");
    families.set(key, member.family);
  }
  return families;
}

function search(db, id, count, tree) {
  const all = db
    .prepare("SELECT record FROM embeddings ORDER BY map_id")
    .all()
    .map(({ record }) => {
      const { map_id, vector } = JSON.parse(record);
      const norm = Math.hypot(...vector);
      return { map_id, v: Float64Array.from(vector, (x) => x / norm) };
    });
  const targets = id ? all.filter((r) => r.map_id === id) : all;
  if (!targets.length) throw Error(id ? "not indexed: " + id : "empty index");
  const families = tree && memberFamilies(tree);
  const candidates = families ? all.filter((b) => families.has(b.map_id)) : all;
  for (const a of targets) {
    const neighbors = [];
    for (const b of candidates) {
      if (a === b) continue;
      let cosine = 0;
      for (let j = 0; j < dimensions; j++) cosine += a.v[j] * b.v[j];
      neighbors.push({ map_id: b.map_id, cosine: Math.max(-1, Math.min(1, cosine)), family: families?.get(b.map_id) });
    }
    // The SQL ordering breaks ties. No membership cutoff or geographic partition.
    neighbors.sort((x, y) => y.cosine - x.cosine);
    console.log(JSON.stringify({ map_id: a.map_id, neighbors: neighbors.slice(0, count) }));
  }
}

function main(args) {
  const { positionals: [command, arg, limit, ...rest], values: { members, replace } } = parseArgs({
    args, allowPositionals: true, options: { members: { type: "string" }, replace: { type: "boolean" } },
  });
  const write = command === "import";
  const count = Number(limit ?? 5);
  if (rest.length || !(
    (write && arg && !limit && !members) ||
    (command === "neighbors" && !replace && Number.isSafeInteger(count) && count > 0) ||
    (command === "export" && !arg && !members && !replace)
  )) throw Error("expected import <records.jsonl> [--replace], neighbors [map_id [count]] [--members <world-tree>], or export");
  const root = cacheRoot();
  if (write) mkdirSync(root, { recursive: true, mode: 0o700 });
  using db = new DatabaseSync(join(root, filename), { readOnly: !write });
  const version = db.prepare("PRAGMA user_version").get().user_version;
  if (!version && write)
    db.exec(
      `CREATE TABLE embeddings(map_id TEXT PRIMARY KEY, record TEXT NOT NULL) STRICT; PRAGMA user_version=${profile};`,
    );
  else if (version !== profile) throw Error(`unsupported ${filename} version ${version}`);
  if (write) ingest(db, arg, replace);
  else if (command === "neighbors") search(db, arg, count, members);
  else
    for (const { record } of db.prepare("SELECT record FROM embeddings ORDER BY map_id").iterate())
      console.log(record);
}
try {
  main(process.argv.slice(2));
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
