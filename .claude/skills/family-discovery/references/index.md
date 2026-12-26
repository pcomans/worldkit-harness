# Dated references and index coverage

Use the map ID to connect the survey to its evidence. [Capture sidecars](../../browserbase/SKILL.md#where-things-live)
carry `key` and `capture_date`. Older private studies may identify the
photo only in a reference packet, `source-note.txt` or `reference-note.md`.
Check the footprint and visible frontage when joining by address. A search
that misses one archive format says little about the others.

For an existing index, compare the survey IDs with `map_id` in the export.
Reference hashes identify exact images without storing paths. A building
absent from the index needs a record before it can be a query.

## Architectural index

From the repository root, use the [discovery tool](../../../../tools/family-discovery.mjs).
It stores one current description per OSM way or relation in Postgres on
Neon, connected to our Vercel project, so every machine and cloud sandbox
searches the same index. `vercel env run` passes the connection to the tool
without writing it to disk. `vercel integration list` names the project the
database belongs to. A sandbox has no Vercel login: pass it `DATABASE_URL`
when you start it and run the tool directly. Vectors are kept as 32-bit
floats. Keep the input JSONL or an export in private durable storage outside Git
so the index can be rebuilt without paying again.

```sh
npm ci
PROJECT=<project>
discover() { vercel env run --project "$PROJECT" -- node tools/family-discovery.mjs "$@"; }
discover import records.jsonl
discover neighbors w123 8 --members "$PLACES/world/world"
discover neighbors
discover export
```

Import before searching. With no ID, search returns five neighbors per
indexed building. A count can follow a single query ID. Results
are JSON Lines with `map_id` and `neighbors` containing `map_id` and
`cosine`. Search compares normalized vectors across the whole index.
There is no membership threshold. Export returns the input format.

For reuse, pass the authored world tree to `--members`. The query can be
unassigned. Only indexed buildings with a `member.json` in that checkout
compete for the available slots. Each hit includes the file’s `family`
(name and version), resolved by map ID at search time. Several examples
can belong to the same family. An empty result says nothing about members
without embeddings. Omit the flag to search every indexed building.

## Embedding record v2

UTF-8 JSON Lines, one object per building. The fields are:

| Field | Value |
| --- | --- |
| `format`, `version` | `"worldkit/family-embedding"`, integer `2` |
| `map_id`, `snapshot` | OSM way or relation key such as `w123` or `r456`, map date `YYYY-MM-DD` |
| `references` | Nonempty array of objects with capture month `date` as `YYYY-MM` and `sha256` as 64 lowercase hex digits of the exact reference image bytes |
| `text` | Exact architectural description used as the embedding input |
| `model` | `openai/text-embedding-3-large` |
| `vector` | Raw 3,072 finite numbers returned for that text, nonzero norm |

Reuse a record when its evidence, map snapshot and text still apply.
For new embeddings the profile is Vercel AI Gateway’s
`https://ai-gateway.vercel.sh/v1/embeddings` endpoint with
`model` as above, `input` containing the exact texts and `encoding_format`
set to `float`. Use the default dimensions and no task prefix. Pair each
response with its input by index. Only the text goes to the model.
Embedding requests are separate paid operations.

Identical imports are idempotent. For a deliberate revision, import the
changed records with `--replace` after checking the source and vector.
A changed text needs its own embedding. A rejected batch leaves existing
records intact. A different embedding space needs a new profile version.
