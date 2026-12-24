// The build's worker threads: independent work on every core, its results
// taken in order.
//
// A task is one exported function of tile-worker.mjs, given plain data. It
// reads nothing the build changes while it runs, so its result does not
// depend on the thread, on how many there are or on which finishes first.
// The build takes the results in the order it asked for them (inOrder), one
// at a time on its own thread, so everything gathered from them, and the
// first failure reported, is the same for any number of workers.
import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";

// Asked for ahead of the result being taken, per worker: enough that none
// waits for work, few enough that finished tiles do not pile up in memory.
const AHEAD = 3;

/** The number of workers: WK_BUILD_WORKERS, or one per core. */
export function workerCount(asked = process.env.WK_BUILD_WORKERS) {
  if (asked === undefined || asked === "") return availableParallelism();
  if (!/^[1-9]\d{0,2}$/u.test(asked)) throw new Error(`WK_BUILD_WORKERS ${asked}: a whole number of workers, 1 to 999`);
  return Number(asked);
}

/**
 * A pool of `size` workers, each started when there is work for it.
 * answer(question): this thread's answer to a task that stops to ask
 * (tile-worker.mjs, ask). limits: each worker's memory (node's
 * resourceLimits). Close it with `await using`.
 */
export function workerPool({ size = workerCount(), script = new URL("../tile-worker.mjs", import.meta.url), limits, answer } = {}) {
  const shared = new Map(); // id -> value, for every worker
  let shares = 0;
  const workers = new Set();
  const waiting = [];
  const failure = (job, error) => new Error(`${job.name}: ${error.message}`, { cause: error });

  function start() {
    const worker = new Worker(script, { resourceLimits: limits });
    const entry = { worker, job: null };
    workers.add(entry);
    for (const [id, value] of shared) worker.postMessage({ share: id, value });
    const lost = (why) => {
      workers.delete(entry);
      const { job } = entry;
      entry.job = null;
      if (job) job.reject(failure(job, new Error(`its worker stopped: ${why.message}`, { cause: why })));
    };
    worker.on("message", (message) => {
      // Closed since it was sent: nothing waits for it.
      if (!workers.has(entry)) return;
      const { job } = entry;
      if (message.question) {
        let reply;
        try {
          reply = { value: answer(message.question) };
        } catch (error) {
          job.reject(failure(job, error));
          reply = { failed: true };
        }
        worker.postMessage(reply);
        Atomics.store(message.bell, 0, 1);
        Atomics.notify(message.bell, 0);
        return;
      }
      entry.job = null;
      job.resolve({ value: message.value, log: message.log, failed: message.error && failure(job, message.error) });
      next(entry);
    });
    // An uncaught error (running out of memory is one), or an exit in the
    // middle of a task: that task fails, by name.
    worker.on("error", lost);
    worker.on("exit", (code) => lost(new Error(`exit ${code}`)));
    return entry;
  }

  function next(entry) {
    const job = waiting.shift();
    if (!job) return;
    entry.job = job;
    entry.worker.postMessage({ task: job.task, data: job.data });
    job.data = null;
  }

  // One task run: { value or failed (its error, named), log (its console
  // lines, not yet said) }.
  function run({ name, task, data }) {
    const { promise, resolve, reject } = Promise.withResolvers();
    waiting.push({ name, task, data, resolve, reject });
    const idle = [...workers].find((entry) => !entry.job) ?? (workers.size < size ? start() : null);
    if (idle) next(idle);
    return promise;
  }

  return {
    size,
    /** Data every task can read (tile-worker.mjs, sharedValue), by the handle
     * returned: { id, name }, passed in a task's data. Typed arrays over
     * shared memory are not copied. Held until the handle is disposed. */
    share(name, value) {
      const id = (shares += 1);
      shared.set(id, value);
      for (const { worker } of workers) worker.postMessage({ share: id, value });
      const handle = { id, name };
      // Not enumerable: a task is sent the rest.
      return Object.defineProperty(handle, Symbol.dispose, { value() {
        shared.delete(id);
        for (const { worker } of workers) worker.postMessage({ drop: id });
      } });
    },
    /**
     * Runs `count` tasks, taskOf(k) → { name (said in a failure), task, data
     * }, and hands take(k, value) each result in order. taskOf is called as a
     * task is sent, in order too.
     */
    async inOrder(count, taskOf, take) {
      const flight = [];
      let sent = 0;
      for (let k = 0; k < count; k += 1) {
        while (sent < count && flight.length < size * AHEAD) {
          // A failure is said when its turn comes, if no earlier task fails.
          const result = Promise.try((k) => run(taskOf(k)), sent);
          result.catch(() => {});
          flight.push(result);
          sent += 1;
        }
        const { value, failed, log } = await flight.shift();
        for (const [level, line] of log) console[level](line);
        if (failed) throw failed;
        take(k, value);
      }
    },
    async [Symbol.asyncDispose]() {
      const running = [...workers];
      workers.clear();
      for (const entry of running) entry.job = null;
      await Promise.all(running.map(({ worker }) => worker.terminate()));
    },
  };
}
