import sharp from "sharp";
import { build } from "esbuild";
import { createServer } from "node:http";
import { readFile, realpath } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

if (!process.argv[2]) throw Error("Expected path to the tiles directory containing tileset.json");
const root = await realpath(process.argv[2]);
const here = fileURLToPath(new URL(".", import.meta.url));
const manifest = await readFile(resolve(root, "tileset.json"));
const version = JSON.parse(manifest).metadata?.properties?.format_version;
if (version !== 5) throw Error("Expected WorldKit format 5, got " + version);

const files = new Map([
  ["/", await readFile(resolve(here, "index.html"))],
  ["/tileset.json", manifest],
]);
const bundle = await build({
  absWorkingDir: here,
  entryPoints: ["viewer.js", "worker.js"],
  outdir: "build",
  write: false,
  bundle: true,
  format: "esm",
  minify: true,
  alias: { "node:util": "./browser.js", "node:zlib": "./browser.js" },
  inject: ["./browser.js"],
  nodePaths: [resolve(here, "node_modules")],
});
for (const file of bundle.outputFiles) files.set("/" + file.path.split("/").pop(), file.contents);

const swatches = await realpath(resolve(here, "../game/textures/swatches"));
const previews = new Map();
const server = createServer(async (req, res) => {
  const path = req.url.split("?")[0];
  try {
    let data = files.get(path);
    const gzip = path === "/physics/index.wasm" && /\bgzip\b/.test(req.headers["accept-encoding"] ?? "");
    if (/^\/physics\/index(?:\.audio(?:\.position)?\.worklet)?\.(?:js|html|pck|wasm|png)$/.test(path)) {
      data = await readFile(resolve(here, "build" + path + (gzip ? ".gz" : "")));
    }
    const swatch = /^\/swatches\/([a-z0-9_]+\.[a-z0-9_]+)\/(texture\.json|(?:basecolor|normal|roughness)\.webp)$/.exec(
      path,
    );
    if (swatch) {
      const file = await realpath(resolve(swatches, swatch[1], swatch[2].replace(".webp", ".png")));
      if (!file.startsWith(swatches + sep)) return res.writeHead(403).end();
      if (path.endsWith(".json")) data = await readFile(file);
      else {
        if (!previews.has(file)) previews.set(file, sharp(file).resize(256, 256).webp({ quality: 88 }).toBuffer());
        data = await previews.get(file);
      }
    }
    if (!data) {
      if (!/^\/[we]\/(t\/\d+\/\d+\/\d+\.glb|s\/\d+\/\d+\/\d+\.subtree)$/.test(path)) return res.writeHead(404).end();
      const file = await realpath(root + path);
      if (!file.startsWith(root + sep)) return res.writeHead(403).end();
      data = await readFile(file);
    }
    const type = path.endsWith(".webp")
      ? "image/webp"
      : path === "/" || path.endsWith(".html")
        ? "text/html"
        : path.endsWith(".wasm")
          ? "application/wasm"
          : path.endsWith(".js")
            ? "text/javascript"
            : path.endsWith(".json")
              ? "application/json"
              : "application/octet-stream";
    if (gzip) res.setHeader("Content-Encoding", "gzip");
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" }).end(data);
  } catch (e) {
    console.error(path, e.message);
    res.writeHead(e.code === "ENOENT" ? 404 : 500).end();
  }
});
server.listen(Number(process.env.PORT ?? 4178), "127.0.0.1", () =>
  console.log("http://127.0.0.1:" + server.address().port),
);
