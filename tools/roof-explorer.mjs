// [Building looks] Explore all game swatches live or print a local HTML snapshot.
//
//   node tools/roof-explorer.mjs --serve
//   node tools/roof-explorer.mjs > /tmp/materials.html

import { createServer } from "node:http";
import { readFileSync, statSync } from "node:fs";
import { readSwatchLibrary, SWATCH_DIR, SWATCH_MAPS } from "../pipeline/lib/swatch-library.mjs";

const template = new URL("./lib/materials.html", import.meta.url);
const kit = name => JSON.parse(readFileSync(new URL("../pipeline/kit/" + name + ".json", import.meta.url)));
const initial = { roof_membrane: "white", roof_gravel_or_pavers: "light_grey", roof_tile: "terracotta_orange",
  roof_shingle: "charcoal", roof_metal: "mid_grey", roof_planted: "green", wood_siding: "blue_grey", brick: "red_brick" };

function library(live) {
  const palette = kit("palette"), catalogue = kit("catalogue");
  const textures = readSwatchLibrary(palette);
  const names = field => new Map(catalogue.parameters.find(p => p.id === field).values.map(v => [v.id, v.name]));
  const roofs = names("roof_material"), walls = names("wall_material");
  const files = new Map();
  const cards = Object.entries(Object.groupBy(palette.swatches, s => s.material)).map(([material, tones]) => {
    const roof = roofs.get(material.replace(/^roof_/, ""));
    const group = !textures.has(tones[0].id) ? "Flat colours" : roof ? "Roofs" : walls.has(material) ? "Walls" : "Defaults";
    const title = roof ?? walls.get(material) ?? ({ roof: "Default roof", massing: "Default building", frame: "Frames" })[material] ?? material;
    const choices = tones.map(s => {
      const maps = {};
      if (textures.has(s.id)) for (const map of SWATCH_MAPS) {
        const file = new URL(s.id + "/" + map + ".png", SWATCH_DIR);
        const path = "/maps/" + s.id + "/" + map + ".png";
        files.set(path, file);
        maps[map] = live ? path + "?v=" + statSync(file).mtimeMs : file.href;
      }
      return { id: s.id, name: s.seed?.replaceAll("_", " ") ?? s.name, hex: s.colour, roughness: s.roughness,
        repeat: textures.get(s.id)?.tile_m, maps };
    });
    return { material, title, group, choices, start: tones.find(s => s.seed === initial[material])?.id ?? tones[0].id };
  });
  return { files, data: JSON.stringify({ live, cards, count: textures.size, flat: palette.swatches.length - textures.size }).replaceAll("<", "\\u003c") };
}

const page = data => readFileSync(template, "utf8").replace("/*DATA*/", () => data);
const args = process.argv.slice(2);
if (!args.length) console.log(page(library(false).data));
else if (args.length === 1 && args[0] === "--serve") {
  let current = library(true);
  const host = "127.0.0.1";
  const server = createServer((req, res) => {
    const send = (type, body, status = 200) => {
      res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
      res.end(body);
    };
    if (req.headers.host !== host + ":" + server.address().port || req.method !== "GET") return send("text/plain", "Forbidden", 403);
    const path = req.url.split("?")[0];
    try {
      if (path === "/" || path === "/library.json") {
        current = library(true);
        return path === "/" ? send("text/html; charset=utf-8", page(current.data)) : send("application/json", current.data);
      }
      const file = current.files.get(path);
      if (file) return send("image/png", readFileSync(file));
      send("text/plain", "Not found", 404);
    } catch (error) {
      send("text/plain; charset=utf-8", error.message, 503);
    }
  });
  server.listen(41738, host, () => console.log("http://" + host + ":" + server.address().port + "/"));
} else throw Error("usage: node tools/roof-explorer.mjs [--serve]");
