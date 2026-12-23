// Only the disposable rehearsal uses this projection. File membership and
// all other bytes stay bound. Never edit the live look used to generate
// façades, diagnostics and tile inputs.
import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { digest, member } from "../../pipeline/lib/file-inventory.mjs";
import { PALETTE, readLook } from "../../pipeline/lib/look-file.mjs";

export function finishInputs(inputs, paths, buildings, root="input") {
  const projected = { ...inputs };
  for (const [id,path] of Object.entries(paths)) {
    const look = buildings.get(id)?.look;
    if (look?.key.map_id !== id) throw Error("Expected resolved look for " + id);
    const file = relative(root,path);
    if (!Object.hasOwn(inputs,file)) throw Error("Look missing from inventory: " + file);
    const bytes = readFileSync(member(root,file));
    if (digest(bytes) !== inputs[file]) throw Error("Look changed during build: " + file);
    const raw = JSON.parse(bytes);
    if (!isDeepStrictEqual(readLook(raw,file),look)) throw Error("Resolved look changed: " + file);
    // A lossless round trip excludes duplicate keys, -0, lossy number
    // conversion and unfamiliar encodings. Otherwise keep the raw digest.
    const encode = () => Buffer.from(JSON.stringify(raw,null,1)+"\n");
    if (!encode().equals(bytes)) continue;
    let changed = false;
    for (const [index,part] of raw.parts.entries()) {
      for (const [zone,answer] of Object.entries(part.answers.wall_colour)) {
        const { material, colour, swatch } = look.parts[index].walls[zone];
        if (answer.pick.length !== 1 || answer.pick[0] !== colour ||
            PALETTE.wall[material]?.[colour] !== swatch) continue;
        answer.pick = [null];
        changed = true;
      }
    }
    if (changed) projected[file] = "resolved-paint-v1/" + digest(encode());
  }
  return projected;
}

// Capture before consumers open the surface, place objects or attach buildings.
// Replay on misses as well as hits, always in producer order. The surface
// closures are bound by the complete fixture scope and actual solver keys.
export function partition(fn, options, read) {
  const { surface, onQuarter, onGroup, onProgress, ...parameters } = options;
  if (parameters.withPartition) throw Error("Unsupported partition mode");
  const calls = read(parameters, () => {
    const records = [];
    const capture = name => (index, built) => records.push([name,index,built]);
    const result = fn({...options,onProgress,onQuarter:capture("onQuarter"),onGroup:capture("onGroup")});
    if (result.partition !== null) throw Error("Unexpected partition result");
    return records;
  });
  for (const [name,index,built] of calls) {
    if (name === "onQuarter" && !onQuarter && !built.length) continue;
    options[name](index,built);
  }
  return {partition:null};
}
