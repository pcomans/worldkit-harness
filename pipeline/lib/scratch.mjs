// The builds' temporary folders. A folder goes with its build, but a build
// that is killed cannot remove its own, and one holds up to gigabytes. So each
// is named after its process, and making one removes those of dead processes.
import { mkdtempDisposableSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Whether a process of that id runs (signal 0 tests, sends nothing; EPERM:
 * it runs as another user). */
export function processRuns(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

/** A new temporary folder of this process for `kind`, in WK_SCRATCH or the
 * system's temporary folder: { path, remove() }, disposable. A folder whose
 * process id is in use, by its own build or a later process, is left alone. */
export function scratchFolder(kind) {
  const root = realpathSync(process.env.WK_SCRATCH || tmpdir());
  for (const name of readdirSync(root)) {
    const pid = /^worldkit-(?:code|land|walls)-(\d+)-[A-Za-z0-9]{6}$/u.exec(name)?.[1];
    if (pid == null || processRuns(Number(pid))) continue;
    // (Retried: a wall fit the killed build left running may still write in it.)
    rmSync(join(root, name), { recursive: true, force: true, maxRetries: 5 });
    console.log(`removed ${join(root, name)}: left by a build that was stopped (process ${pid})`);
  }
  return mkdtempDisposableSync(join(root, `worldkit-${kind}-${process.pid}-`));
}
