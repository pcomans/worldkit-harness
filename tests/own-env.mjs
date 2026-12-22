// The environment a test gives a child it spawns: this process's without
// any WK_ variable (the machine lock's path, the mark of a command run under
// the lock), with `extra` set. Tests run under the lock (the gate's npm-test,
// `machine-lock run -- npm test`); no inherited WK_ variable may change a
// test's result.
import { join } from "node:path";

import { takeLock } from "../tools/machine-lock.mjs";

export const ownEnv = (extra = {}) => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("WK_"))), ...extra });

/** A lock of this test process's own, in a private file in `dir` that no
 * other job uses, taken at once: { env (the mark and WK_MACHINE_LOCK, for
 * ownEnv), release() }. A heavy entry point a test starts (godot-tests,
 * compare-builds, breaks on made-up inputs: light) passes its check under
 * it; it excludes no one (tools/machine-lock.mjs, lockRefusal). */
export async function ownLock(dir, name = "a test's own lock") {
  const file = join(dir, "own-machine.lock");
  const lock = await takeLock({ file, name, job: "test", heldAbove: "", maxWaitS: 0, say: () => {} });
  return { env: { ...lock.env, WK_MACHINE_LOCK: file }, release: () => lock.release() };
}
