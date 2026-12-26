// [Building looks] Candidate search across places using architectural descriptions, in our Postgres on Neon.
//
//   vercel env run --project <project> -- node tools/family-discovery.mjs import <records.jsonl> [--replace]
//   vercel env run --project <project> -- node tools/family-discovery.mjs neighbors [map_id [count]] [--members <world-tree>]
//   vercel env run --project <project> -- node tools/family-discovery.mjs export
//
// See .claude/skills/family-discovery/references/index.md for the embedding profile and access.
// JSON Lines on stdout. This authoring index never changes the world.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import pg from "pg";
import { MEMBER_FILE, scanTree } from "../pipeline/lib/world-tree.mjs";

const model = "openai/text-embedding-3-large";
const dimensions = 3072;
const profile = 2;
const table = `family_embeddings_v${profile}`;
const schema = `CREATE EXTENSION IF NOT EXISTS vector;
  CREATE TABLE IF NOT EXISTS ${table} (
    map_id text COLLATE "C" PRIMARY KEY, snapshot date NOT NULL, "references" jsonb NOT NULL,
    text text NOT NULL, model text NOT NULL, vector vector(${dimensions}) NOT NULL)`;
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

async function ingest(db, path, replace) {
  const records = new Map();
  for (const [index, line] of readFileSync(path, "utf8").split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try {
      const r = parseRecord(line);
      if (records.has(r.map_id)) throw Error("duplicate map_id " + r.map_id);
      records.set(r.map_id, { ...r, vector: JSON.stringify(r.vector) });
    } catch (e) {
      throw Error(path + ":" + (index + 1) + ": " + e.message);
    }
  }
  if (!records.size) throw Error(path + ": no records");
  const rows = [...records.values()];
  let changed = 0;
  await db.query("BEGIN");
  try {
    for (let i = 0; i < rows.length; i += 100) {
      const written = await db.query(
        `INSERT INTO ${table} AS old
         SELECT map_id, snapshot, "references", text, model, vector::vector FROM jsonb_to_recordset($1::jsonb)
           AS r(map_id text, snapshot date, "references" jsonb, text text, model text, vector text)
         ON CONFLICT (map_id) DO UPDATE SET snapshot = excluded.snapshot, "references" = excluded."references",
           text = excluded.text, model = excluded.model, vector = excluded.vector
         WHERE (old.*) IS DISTINCT FROM (excluded.*)
         RETURNING map_id, xmax <> 0 AS revised`,
        [JSON.stringify(rows.slice(i, i + 100))],
      );
      const revised = written.rows.find((r) => r.revised);
      if (revised && !replace)
        throw Error(revised.map_id + " already indexed with different evidence or vector, use --replace to update");
      changed += written.rows.length;
    }
    await db.query("COMMIT");
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  }
  return { records: rows.length, changed };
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

async function* search(db, id, count, tree) {
  const families = tree && memberFamilies(tree);
  // The map ID breaks ties. No membership cutoff or geographic partition.
  const { rows } = await db.query(
    `SELECT a.map_id, coalesce(json_agg(json_build_object('map_id', b.map_id, 'cosine', b.cosine)
         ORDER BY b.cosine DESC, b.map_id) FILTER (WHERE b.map_id IS NOT NULL), '[]') AS neighbors
     FROM ${table} a LEFT JOIN LATERAL (
       SELECT map_id, 1 - (vector <=> a.vector) AS cosine FROM ${table}
       WHERE map_id <> a.map_id AND ($3::text[] IS NULL OR map_id = ANY ($3))
       ORDER BY vector <=> a.vector, map_id LIMIT $2) b ON true
     WHERE $1::text IS NULL OR a.map_id = $1 GROUP BY a.map_id ORDER BY a.map_id`,
    [id ?? null, count, families ? [...families.keys()] : null],
  );
  if (!rows.length) throw Error(id ? "not indexed: " + id : "empty index");
  for (const { map_id, neighbors } of rows)
    yield { map_id, neighbors: neighbors.map((n) => ({ ...n, family: families?.get(n.map_id) })) };
}

async function* records(db) {
  for (let last = ""; ; ) {
    const { rows } = await db.query(
      `SELECT map_id, snapshot::text, "references", text, model, vector::text FROM ${table}
       WHERE map_id > $1 ORDER BY map_id LIMIT 200`,
      [last],
    );
    if (!rows.length) return;
    for (const r of rows)
      yield { format: "worldkit/family-embedding", version: profile, ...r, vector: JSON.parse(r.vector).map(Math.fround) };
    last = rows.at(-1).map_id;
  }
}

/** Runs one command on a connected Postgres with pgvector, yielding what it prints. */
export async function* discover(db, args) {
  const { positionals: [command, arg, limit, ...rest], values: { members, replace } } = parseArgs({
    args, allowPositionals: true, options: { members: { type: "string" }, replace: { type: "boolean" } },
  });
  const count = Number(limit ?? 5);
  if (rest.length || !(
    (command === "import" && arg && !limit && !members) ||
    (command === "neighbors" && !replace && Number.isSafeInteger(count) && count > 0) ||
    (command === "export" && !arg && !members && !replace)
  )) throw Error("expected import <records.jsonl> [--replace], neighbors [map_id [count]] [--members <world-tree>], or export");
  if (command === "import") {
    for (const statement of schema.split(";")) await db.query(statement);
    yield await ingest(db, arg, replace);
  } else yield* command === "neighbors" ? search(db, arg, count, members) : records(db);
}

if (import.meta.main) {
  try {
    if (!process.env.DATABASE_URL) throw Error("no DATABASE_URL: run this through `vercel env run`");
    const url = new URL(process.env.DATABASE_URL);
    url.searchParams.set("sslmode", "verify-full");
    const db = new pg.Client({ connectionString: url.href });
    await db.connect();
    try {
      for await (const line of discover(db, process.argv.slice(2))) console.log(JSON.stringify(line));
    } finally {
      await db.end();
    }
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
