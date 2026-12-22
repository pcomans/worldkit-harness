// Build an isolated web export, leaving the native project and its imports untouched.
import { gzipSync } from "node:zlib";
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const here = fileURLToPath(new URL(".", import.meta.url));
const project = resolve(here, "build/simulation");
const out = resolve(here, "build/physics");
const game = resolve(here, "../game");
mkdirSync(project, { recursive: true });
mkdirSync(out, { recursive: true });
for (const name of ["car", "raycast_car", "wheeled_car", "jet_visual", "player_controller", "player_camera", "chase_camera"])
  copyFileSync(resolve(game, "scripts", name + ".gd"), resolve(project, name + ".gd"));
// The web preview doesn't ship the native HUD that supplies the extra
// T2 readout. Keep ViewLinks' URL generation and rounding intact.
const links = readFileSync(resolve(game, "scripts/view_links.gd"), "utf8");
writeFileSync(
  resolve(project, "view_links.gd"),
  links.replace("WhereIndicator.cell_id(view.look_at.lat, view.look_at.lon)", '""'),
);
const layers = readFileSync(resolve(game, "scripts/world_loader.gd"), "utf8").match(
  /^const (?:WORLD|EDGE|WATER|CONTEXT)_LAYER := .*$/gm,
);
writeFileSync(resolve(project, "layers.gd"), "class_name WorldLoader\nextends Node\n" + layers.join("\n") + "\n");
for (const file of ["simulation.gd", "simulation.tscn", "export_presets.cfg"])
  copyFileSync(resolve(here, "physics", file), resolve(project, file));
const physics = readFileSync(resolve(game, "project.godot"), "utf8").split("[physics]")[1].split("[")[0];
writeFileSync(
  resolve(project, "project.godot"),
  `config_version=5
[application]
config/name="WorldKit browser simulation"
run/main_scene="res://simulation.tscn"
[display]
window/size/viewport_width=2
window/size/viewport_height=2
[audio]
driver/driver="Dummy"
[physics]
${physics}
[rendering]
renderer/rendering_method="gl_compatibility"
renderer/rendering_method.web="gl_compatibility"
`,
);
for (const args of [["--import"], ["--export-release", "Web", resolve(out, "index.html")]]) {
  execFileSync(process.env.WH_GODOT || "godot", ["--headless", "--path", project, ...args], { stdio: "inherit" });
}

const wasm = resolve(out, "index.wasm");
writeFileSync(wasm + ".gz", gzipSync(readFileSync(wasm), { level: 6 }));
