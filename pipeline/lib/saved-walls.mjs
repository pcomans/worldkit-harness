// The machine's saved wall solutions, limited in size. Each holds up to a
// gigabyte and every change to the survey, the map or the fitter saves another,
// so they fill a disk within days. The other saved results are small.
import { lstatSync, readdirSync, rmSync, utimesSync } from "node:fs";
import { join } from "node:path";

const LIMIT = 10 * 2 ** 30;

/** Whether `file` is saved, marking it as used now: the last to be removed.
 * A build marks a solution before it reads it. */
export function useWalls(file) {
  const now = new Date();
  try {
    utimesSync(file, now, now);
    return true;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return false;
  }
}

/** Removes the wall solutions in `folder` used longest ago, until the rest
 * take at most `limit` bytes. A build that needs one again solves it again. */
export function limitWalls(folder, limit = LIMIT) {
  const statOf = (file) => lstatSync(file, { throwIfNoEntry: false });
  const saved = readdirSync(folder).filter((name) => /^[a-f0-9]{64}\.walls$/u.test(name))
    .map((name) => ({ file: join(folder, name), stat: statOf(join(folder, name)) }))
    .filter(({ stat }) => stat).sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
  let kept = 0, removed = 0;
  for (const { file, stat } of saved) {
    kept += stat.size;
    // (Read again: another build may have begun to use it.)
    if (kept <= limit || statOf(file)?.mtimeMs !== stat.mtimeMs) continue;
    rmSync(file, { force: true });
    removed += 1;
  }
  if (removed) console.log(`removed ${removed} saved wall solutions, those used longest ago: the rest take at most ${(limit / 2 ** 30).toFixed(1)} GiB`);
}
