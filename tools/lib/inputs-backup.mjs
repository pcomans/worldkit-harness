// A private backup of what a fetch downloads (docs/WORLD_STORAGE.md,
// Backing up inputs), for when a source removes a file. WK_INPUTS_REMOTE
// names an rclone target; without it nothing is backed up or asked for.
// It holds geofabrik/<dated name>, the regional maps, and objects/<sha256>,
// a place's pinned downloads. Files are only added.

import { spawnSync } from "node:child_process";
import { linkSync, mkdtempDisposableSync, readFileSync, realpathSync, renameSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { digest } from "../../pipeline/lib/file-inventory.mjs";
import { publishDownloads, remote, transfer } from "../../pipeline/lib/shared-cache.mjs";
import { recordedSnapshot } from "./fetch-plan.mjs";

const VARIABLE = "WK_INPUTS_REMOTE";
const regions = () => remote("geofabrik", VARIABLE);

/** The size of a regional map in the backup; null when it holds none, or no backup is set. */
export function backedUpBytes(name) {
  if (!process.env[VARIABLE]) return null;
  const result = spawnSync("rclone", ["lsjson", regions(), "--files-only", "--include", `/${name}`], { encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status === 3) return null; // no such folder: nothing backed up yet
  if (result.status !== 0) throw new Error(`the inputs backup (${VARIABLE}) could not be read: ${result.stderr.trim()}`);
  return JSON.parse(result.stdout).find((file) => file.Name === name)?.Size ?? null;
}

/** Copies a regional map from the backup to `path`; the caller checks it. */
export function restoreRegion(name, path) {
  using work = mkdtempDisposableSync(join(dirname(path), ".restore-"));
  transfer(["copy", regions(), work.path, "--max-depth", "1", "--include", `/${name}`]);
  renameSync(join(work.path, name), path);
}

function backUpRegion(path) {
  // One linked file in a folder of its own: rclone copies folders, and a
  // single-object copy to B2 can report success without one (shared-cache.mjs).
  using work = mkdtempDisposableSync(join(dirname(path), ".backup-"));
  linkSync(realpathSync(path), join(work.path, basename(path)));
  transfer(["copy", work.path, regions(), "--immutable", "--checksum"]);
  transfer(["check", work.path, regions(), "--one-way"]);
}

/** Backs up a finished fetch: its regional map and the files its lock pins. */
export function backUpInputs(placePath, cacheDir, log) {
  if (!process.env[VARIABLE]) return;
  const read = (name) => JSON.parse(readFileSync(join(dirname(placePath), name), "utf8"));
  const { file } = recordedSnapshot(read("sources.json"));
  const pin = read("downloads.lock.json");
  try {
    backUpRegion(join(cacheDir, file));
    publishDownloads(pin, digest(JSON.stringify(pin)), VARIABLE);
  } catch (cause) {
    throw new Error(`The fetch finished and its files are saved here, but backing them up (${VARIABLE}) failed: ${cause.message}`, { cause });
  }
  log(`inputs backed up: ${file} and ${Object.keys(pin.files).length} pinned files`);
}
