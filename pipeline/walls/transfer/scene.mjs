// Observe the same build and the exact GLBs the regular writer receives.
// Retain the study's portable record of each barrier's map ownership.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, linkSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { serialize } from "node:v8";
import { zstdCompressSync } from "node:zlib";
import { placeIdentity } from "./source.mjs";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

function sources() {
  const base = new URL("../../", import.meta.url);
  const names = ["build-world.mjs", "solve-place.mjs"];
  for (const sub of ["steps", "lib", "walls/transfer"]) {
    for (const file of readdirSync(new URL(sub, base)).sort()) {
      if (file.endsWith(".mjs")) names.push(sub + "/" + file);
    }
  }
  return Object.fromEntries(
    names.map((file) => [file, sha(readFileSync(new URL(file, base)))]),
  );
}

// The tiles' files are written once and never changed: linked, copied only
// to another file system.
function link(names, from, to) {
  for (const name of names) {
    try {
      linkSync(join(from, name), join(to, name));
    } catch (error) {
      if (error.code !== "EXDEV") throw error;
      copyFileSync(join(from, name), join(to, name));
    }
  }
}

export function capture(dir) {
  const index = [];
  let identity, placePath, code;
  function save(name, bytes) {
    writeFileSync(join(dir, name), bytes, { flag: "wx" });
    return sha(bytes);
  }
  const json = (name, obj) => save(name, JSON.stringify(obj) + "\n");
  return {
    begin(file) {
      if (identity) throw Error("Duplicate capture source");
      placePath = file;
      identity = placeIdentity(file);
      code = sources();
      mkdirSync(dir);
    },
    tile(opts, stage, rows, glb) {
      const id = [opts.L, opts.x, opts.y].join("-");
      const barriers = rows.map(({ source_key, ...record }) => {
        if (!source_key) throw Error("Missing barrier provenance on " + id);
        return { researchKey: source_key, ...record };
      });
      const bytes = zstdCompressSync(serialize({ opts, stage, barriers }));
      const stageSha256 = save(id + ".zst", bytes);
      index.push({ ...opts, id, sha256: sha(glb), stageSha256 });
    },
    /** Puts the tiles so far in a new folder; returns their index, for restore. */
    save(to) {
      mkdirSync(to);
      link(index.map(({ id }) => id + ".zst"), dir, to);
      return index;
    },
    restore(from, saved) {
      if (index.length) throw Error("Tiles captured before the saved ones");
      link(saved.map(({ id }) => id + ".zst"), from, dir);
      for (const row of saved) index.push(row);
    },
    finish({ materials, ...site }, { tiles, metadata }) {
      if (!identity || !index.length || index.length !== tiles.length)
        throw Error("Missing observed input");
      assert.deepEqual(identity, placeIdentity(placePath));
      assert.deepEqual(identity.origin, site.origin);
      assert.deepEqual(code, sources());
      for (const [i, tile] of tiles.entries()) {
        assert.equal(index[i].id, [tile.L, tile.x, tile.y].join("-"));
        assert.equal(index[i].sha256, sha(tile.glb));
      }
      const mapHash = json("map.json", site);
      const materialsHash = save(
        "materials.zst",
        zstdCompressSync(serialize(materials)),
      );
      json("index.json", {
        identity,
        mapHash,
        materialsHash,
        node: process.version,
        sources: code,
        index,
        metadata,
        origin: site.origin,
      });
    },
  };
}
