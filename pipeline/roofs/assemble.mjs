import { upperFace } from "./face.mjs";
import { reopen } from "../lib/replace-building.mjs";
import { tileLinesMm, srgbToLinear } from "../lib/tiles3d-write.mjs";
import { tileAt, contentUri } from "../lib/quad-grid.mjs";
import { scan } from "./scan.mjs";
import { headingUnits } from "../lib/street-objects.mjs";
import { isFacade, LANDMARK, validateVariant } from "../lib/structure-models.mjs";
import { readTile, parseGlb } from "../lib/glb-read.mjs";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { scratchFolder } from "../lib/scratch.mjs";
const read = (file) => JSON.parse(fs.readFileSync(file));
const kit = read(path.join(import.meta.dirname, "kit.json"));
const defaults = path.resolve(import.meta.dirname, "../../assets");

// The fixture suffix is regenerated on update. Never renumber authored models.
export function detachRoofs(library) {
  const kind = library.kinds.find((k) => k.index === LANDMARK.index);
  const ids = new Set();
  if (!kind) return ids;
  const names = new Set(Object.values(kit).map((v) => v.name));
  const start = kind.variants.findIndex((v) => names.has(v.name));
  if (start < 0) return ids;
  for (const variant of kind.variants.slice(start)) {
    assert(names.delete(variant.name), "unexpected landmark in flat roof suffix");
    ids.add(variant.index);
  }
  assert.equal(names.size, 0, "incomplete flat roof kit");
  kind.variants.length = start;
  if (!start) library.kinds = library.kinds.filter((k) => k !== kind);
  else kind.draw_m = Math.max(...kind.variants.map((v) => v.lods.at(-1).until_m));
  return ids;
}

function registerRoofs(library, assets = defaults) {
  // Match the facade's mesh transitions, but keep the kit's shorter visibility limit.
  const facade = read(path.join(assets, "models/structures/library.json")).variants.find(isFacade);
  assert(facade, "missing facade kit for roof detail levels");
  validateVariant({ ...facade, colliders: facade.collision });
  let kind = library.kinds.find((k) => k.index === LANDMARK.index);
  if (!kind) {
    kind = { ...LANDMARK, variants: [], draw_m: 0 };
    library.kinds.push(kind);
  }
  const ls = kind.variants,
    ids = {};
  for (const [k, model] of Object.entries(kit)) {
    const lods = model.lods.map((level, i) =>
      i === model.lods.length - 1 ? level : { ...level, until_m: facade.lods[i].until_m },
    );
    const v = { ...model, lods };
    validateVariant(v);
    assert(!ls.some((m) => m.name === v.name), "kit already installed");
    for (const l of v.lods) {
      const b = fs.readFileSync(path.join(assets, "models/structures", l.file));
      assert.equal(createHash("sha256").update(b).digest("hex"), l.sha256);
      kind.draw_m = Math.max(kind.draw_m, l.until_m);
    }
    ids[k] = ls.length;
    ls.push({ ...v, index: ls.length });
  }

  return ids;
}

// Run once on the final tile set, after block ownership is decided.
// All coordinates and heights come from the same geometry the player reads.
export function finishRoofs({ tiles, projection: proj, assets = defaults, library, features, statsRows, out }) {
  const ordered = tiles.filter((t) => t.glb).sort((a, b) => a.x - b.x || a.y - b.y || a.L - b.L);
  const byName = new Map(ordered.map((t) => [contentUri(t.L, t.x, t.y), t]));
  const changes = new Map(),
    sites = new Map(),
    tops = new Map();
  const stats = { sites: 0, objects: 0, modified: 0, levelInstances: {}, byModel: {} };
  using work = scratchFolder("roofs");
  const file = (name) => path.join(work.path, name);
  const uses = new Map();
  let loaded = false;
  function mapped(key) {
    if (!loaded) {
      for (const { source_key, tags } of features()) {
        if (tags?.building || tags?.["building:part"])
          uses.set(source_key, tags["building:use"] || tags.building || "yes");
      }
      loaded = true;
    }
    return uses.has(key);
  }
  if (!scan(ordered, proj, file("planes.jsonl"), mapped)) return stats;
  fs.writeFileSync(file("uses.json"), JSON.stringify(Object.fromEntries(uses)));
  execFileSync("python3", ["-IB", path.join(import.meta.dirname, "roofs.py")], { cwd: work.path, stdio: "inherit" });
  const layouts = read(file("layout.json"));
  const ids = layouts.length ? registerRoofs(library, assets) : {};
  function mark(L, pt) {
    const { x, y } = tileAt(L, ...proj.toLonLat(pt)),
      f = contentUri(L, x, y);
    if (!changes.has(f)) changes.set(f, { x, y, L, bounds: tileLinesMm(L, x, y, proj), objects: [] });
    return changes.get(f);
  }
  const corrected = new Set(),
    special = new Map(),
    skipped = [];
  let covered = new Set(),
    tinted = new Set();
  for (const d of layouts.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))) {
    const available = (L, pt) => {
      const { x, y } = tileAt(L, ...proj.toLonLat(pt));
      return byName.has(contentUri(L, x, y));
    };
    if (
      [14, 15, 16, 17, 18].some((L) => !available(L, d.at)) ||
      d.placements.some(([k, x, y]) =>
        [18, 17, ...(/^(core|unit)/.test(k) ? [16] : [])].some((L) => !available(L, [d.at[0] + x, d.at[1] + y])),
      )
    ) {
      skipped.push(d.key);
      continue;
    }
    tops.set(d.key, d.z);
    if (d.cap) special.set(d.key, d.z);
    assert(!sites.has(d.key));
    sites.set(d.key, d.finish);
    for (const [x, y] of d.tiles) {
      const [w, s, e, n] = tileLinesMm(18, x, y, proj);
      for (let L = 18; L >= 14; L--) {
        const pt = [(w + e) / 2000, (s + n) / 2000];
        if (available(L, pt)) mark(L, pt);
      }
    }
    if (d.placements.length) covered.add(d.key);
    for (const [k, dx, dy, bearing, scale] of d.placements) {
      assert(k in ids);
      const pt = [d.at[0] + dx, d.at[1] + dy];
      stats.objects++;
      stats.byModel[k] = (stats.byModel[k] || 0) + 1;
      const min = k.startsWith("core") || k.startsWith("unit") ? 16 : 17;
      for (let L = 18; L >= min; L--) {
        const t = mark(L, pt),
          [w, s, e, n] = t.bounds;
        const at = [(1000 * pt[0] - w) / (e - w), d.z, (n - 1000 * pt[1]) / (n - s)];
        assert(
          at[0] >= -0.00002 &&
            at[0] <= 1.00002 &&
            at[2] >= -0.00002 &&
            at[2] <= 1.00002 &&
            scale > 0 &&
            Number.isFinite(d.z),
          d.key + " " + at,
        );
        t.objects.push({
          kind: LANDMARK.index,
          variant: ids[k],
          model: 0,
          flags: 15,
          heading: headingUnits(bearing),
          scale,
          at,
        });
        stats.levelInstances[L] = (stats.levelInstances[L] || 0) + 1;
      }
    }
  }
  const matCache = new Map();
  function swatch(name) {
    if (!matCache.has(name)) {
      const p = path.join(assets, "textures/swatches", name.slice(7)) + "/";
      const rgb = Buffer.from(read(p + "dial.json").target_colour.slice(1), "hex");
      matCache.set(name, {
        name,
        pbrMetallicRoughness: {
          baseColorFactor: [...Array.from(rgb, (c) => +srgbToLinear(c / 255).toFixed(6)), 1],
          metallicFactor: 0,
          roughnessFactor: read(p + "texture.json").roughness_mean,
        },
      });
    }
    return matCache.get(name);
  }
  function column(raw, c) {
    const data = Buffer.from(raw(c.values)),
      o = Buffer.from(raw(c.stringOffsets)),
      a = [];
    for (let i = 0; i + 4 < o.length; i += 4) a.push(data.toString("utf8", o.readUInt32LE(i), o.readUInt32LE(i + 4)));
    return a;
  }
  function inventory(b, t, output) {
    const r = readTile(b, t),
      rows = [];
    for (const m of r.meshes())
      if (["pieces", "buildings"].includes(m.kind))
        for (const p of m.primitives) {
          const a = p.p,
            I = p.indices;
          for (let i = 0; i < I.length; i += 3) {
            const k = r.features[p.feature_ids?.[I[i]]]?.key;
            if (!special.has(k)) continue;
            const [v, w, l] = [I[i] * 3, I[i + 1] * 3, I[i + 2] * 3];
            const z = special.get(k),
              ys = [v, w, l].map((q) => a[q + 1]);
            const top =
              Math.max(...ys) - Math.min(...ys) <= 0.012 &&
              ys.every((h) => Math.abs(h - z) < 0.016) &&
              (a[w + 2] - a[v + 2]) * (a[l] - a[v]) > (a[l + 2] - a[v + 2]) * (a[w] - a[v]);
            if (top && output) assert.equal(p.material.name, sites.get(k));
            rows.push(
              [k, top ? "surface" : p.material.name, ...[v, w, l].map((q) => a.slice(q, q + 3).join(",")).sort()].join(
                "|",
              ),
            );
          }
        }
    return rows.sort();
  }
  function patch(bytes, t) {
    const { writer, raw } = reopen(bytes),
      J = writer.json,
      tab = J.extensions?.EXT_structural_metadata?.propertyTables?.[0],
      ex = J.asset.extras;
    const l = ex.objects?.length || 0;
    if (t.objects.length) (ex.objects ??= []).push(...t.objects);
    const editedMeshes = new Set(),
      changed = new Set();
    if (tab) {
      const keys = column(raw, tab.properties.key),
        mats = column(raw, tab.properties.material);
      const hasCap = keys.some((k) => special.has(k));

      for (const [index, mesh] of J.meshes.entries()) {
        const node = J.nodes.find((n) => n.mesh === index && /^(pieces|buildings)_/.test(n.name));
        const cap = hasCap && node;
        const prim = [];
        for (const p of mesh.primitives) {
          const m = J.materials[p.material];
          if (!node || !m || (!m.name.startsWith("swatch_roof") && !cap) || p.attributes._FEATURE_ID_0 === undefined) {
            prim.push(p);
            continue;
          }
          const fa = J.accessors[p.attributes._FEATURE_ID_0],
            ia = J.accessors[p.indices],
            stride = writer.views[fa.bufferView].stride,
            fb = Buffer.from(raw(fa.bufferView)),
            ib = Buffer.from(raw(ia.bufferView)),
            groups = new Map();
          const wall = !m.name.startsWith("swatch_roof");
          const pos = J.accessors[p.attributes.POSITION],
            ps = writer.views[pos.bufferView].stride;
          const coords = Buffer.from(raw(pos.bufferView));
          const size = { 5121: 1, 5123: 2, 5125: 4 }[fa.componentType],
            width = ib.length / ia.count;
          const id = (i) => fb.readUIntLE(ib.readUIntLE(i * width, width) * stride, size);
          for (let i = 0; i < ia.count; i += 3) {
            const f = id(i);
            assert.equal(f, id(i + 1));
            assert.equal(f, id(i + 2));
            const key = keys[f];
            let name = m.name;
            if (wall ? special.has(key) : tops.has(key)) {
              const z = tops.get(key);
              const vs = [0, 1, 2].map((j) => ib.readUIntLE((i + j) * width, width) * ps);
              const vertices = vs.map((v) => [
                coords.readUInt16LE(v),
                node.translation[1] + node.scale[1] * coords.readUInt16LE(v + 2),
                coords.readUInt16LE(v + 4),
              ]);
              if (upperFace(vertices, z)) {
                name = sites.get(key);
                if (wall) editedMeshes.add(index);
                if (wall && t.L === 18) corrected.add(key);
              }
            }
            if (name !== m.name) {
              if (!wall) mats[f] = name;
              changed.add(f);
              if (t.L === 18) tinted.add(key);
            }
            if (!groups.has(name)) groups.set(name, []);
            groups.get(name).push(i);
          }
          if (groups.size === 1 && groups.has(m.name)) {
            prim.push(p);
            continue;
          }
          for (const [name, tri] of groups) {
            let mi = J.materials.findIndex((m) => m.name === name);
            if (mi < 0) mi = J.materials.push(swatch(name)) - 1;
            let indices = p.indices;
            if (groups.size > 1) {
              const b = Buffer.alloc(tri.length * 3 * width);
              tri.forEach((i, j) => ib.copy(b, j * 3 * width, i * width, (i + 3) * width));
              const view = writer.view(b, { mode: "TRIANGLES", count: tri.length * 3, target: 34963 });
              indices = writer.accessor({ ...ia, bufferView: view, count: tri.length * 3 });
            }
            const attributes = { ...p.attributes };
            if (wall && name !== m.name) delete attributes.COLOR_0;
            prim.push({ ...p, attributes, indices, material: mi });
          }
        }
        mesh.primitives = prim;
      }
      if (changed.size) {
        const c = tab.properties.material,
          offs = new Uint32Array(mats.length + 1);
        mats.forEach((s, i) => (offs[i + 1] = offs[i] + Buffer.byteLength(s)));
        c.values = writer.view(Buffer.from(mats.join("")));
        c.stringOffsets = writer.view(new Uint8Array(offs.buffer));
      }
    }
    if (!changed.size && !t.objects.length) return bytes;
    const result = writer.finish(),
      v = parseGlb(result),
      u = parseGlb(bytes);
    // Reopen preserves the original views in order. The terrain, vertex data,
    // collision, and original indices must remain byte-identical.
    assert(Buffer.from(v.bin.subarray(0, u.bin.length)).equals(Buffer.from(u.bin)), "original buffers");
    assert.deepEqual(v.json.nodes, u.json.nodes);
    assert.deepEqual((v.json.asset.extras.objects || []).slice(0, l), u.json.asset.extras.objects || []);
    assert.deepEqual((v.json.asset.extras.objects || []).slice(l), t.objects);
    assert.deepEqual(v.json.accessors.slice(0, u.json.accessors.length), u.json.accessors);
    for (let j = 0; j < u.json.meshes.length; j++) {
      const a = u.json.meshes[j],
        b = v.json.meshes[j];
      if (
        !editedMeshes.has(j) &&
        a.primitives.every((p) => !u.json.materials[p.material]?.name.startsWith("swatch_roof"))
      )
        assert.deepEqual(a, b);
      assert.equal(
        a.primitives.reduce((n, p) => n + u.json.accessors[p.indices].count, 0),
        b.primitives.reduce((n, p) => n + v.json.accessors[p.indices].count, 0),
      );
    }
    if (editedMeshes.size) {
      assert.deepEqual(inventory(bytes, t, false), inventory(result, t, true));
    }
    readTile(result, t);
    stats.modified++;
    return result;
  }
  for (const [i, tile] of tiles.entries()) {
    const name = contentUri(tile.L, tile.x, tile.y);
    const edit = changes.get(name);
    if (!edit) continue;
    try {
      tile.glb = patch(tile.glb, edit);
    } catch (e) {
      throw Error("flat roofs in " + name + ": " + e.message, { cause: e });
    }
    if (statsRows) {
      statsRows[i].bytes = tile.glb.length;
      statsRows[i].objects += edit.objects.length;
    }
    changes.delete(name);
  }
  assert.equal(changes.size, 0);
  assert.equal(corrected.size, special.size);
  Object.assign(stats, {
    sites: sites.size,
    withObjects: covered.size,
    tinted: tinted.size,
    corrected: corrected.size,
    skipped: skipped.length,
  });
  if (out)
    fs.writeFileSync(
      path.join(out, "flat-roofs.json"),
      JSON.stringify({
        invented: true,
        stats,
        skipped,
        corrected: [...corrected],
        decisions: read(file("audit.json")),
      }),
    );
  console.log(
    "flat roofs: " +
      stats.sites +
      " sites, " +
      stats.objects +
      " shared instances, " +
      stats.skipped +
      " missing tile coverage",
  );
  return stats;
}
