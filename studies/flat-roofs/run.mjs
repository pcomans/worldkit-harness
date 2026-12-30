import { scan } from "./scan.mjs";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
const [city, map, assets, work, west, south, east, north] = process.argv.slice(2);
if (!north || ![city, map, assets, work].every((s) => path.isAbsolute(s)))
  throw Error("Expected absolute world, map.geojsonl, assets, fresh directory and west south east north");
fs.mkdirSync(work);
process.chdir(work);
fs.symlinkSync(assets, "assets");
scan(city);
execFileSync(process.env.PYTHON || "python3", [path.join(import.meta.dirname, "roofs.py"), map], { stdio: "inherit" });
execFileSync(
  process.execPath,
  [path.join(import.meta.dirname, "assemble.mjs"), city, "prototype", west, south, east, north],
  { stdio: "inherit" },
);
