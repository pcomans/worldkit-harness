// The vocabulary is unchanged. A contradictory roof needs a new reading
// of the evidence, never a guess about which of the two answers to keep.
import { CATALOGUE, readLook } from "../lib/look-file.mjs";

export const MIGRATION = Object.freeze({ by: "catalogue-1.5-to-1.6", from: "1.5", to: "1.6" });
const previous = { ...CATALOGUE, version: MIGRATION.from, forbidden_roof_pairs: [] };

export function migrateLook(input, { date, label = "look" }) {
  const current = input.written?.migrations?.at(-1)?.to ?? input.written?.catalogue;
  if (current !== MIGRATION.from) throw Error(`${label}: written.catalogue: ${current} is not ${MIGRATION.from}`);
  readLook(input, label, { catalogue: previous });
  const look = structuredClone(input);
  (look.written.migrations ??= []).push({ ...MIGRATION, date });
  readLook(look, label);
  return look;
}

export function migrateAll(entries, { date, readings = [] }) {
  if (readings.length) throw Error("catalogue 1.6 carries existing picks only, no readings accepted");
  const looks = entries.map(({ label, look }) => migrateLook(look, { date, label }));
  const carried = looks.reduce((n, look) => n + look.parts.length, 0);
  const counts = {};
  for (const id of ["roof_shape", "roof_material"]) counts[id + ".pick"] = { carried, inferred: 0, not_asked: 0 };
  return { looks, counts };
}
