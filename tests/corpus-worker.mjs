// Runs one corpus file's cases from workerData.start on, for runCorpus
// (corpus-check.mjs): posts { type: "begin", index, id } before each case,
// { type: "result", id, status ("ok", "wrong", "throw" or "skipped"), why } after it and { type: "done" } at the end.

import { parentPort, workerData } from "node:worker_threads";

import { checkCase, readCorpus } from "./corpus-check.mjs";

const { cases } = readCorpus(workerData.file);
for (let index = workerData.start; index < cases.length; index += 1) {
  const { id } = cases[index];
  parentPort.postMessage({ type: "begin", index, id });
  let why;
  try {
    why = checkCase(cases[index]);
  } catch (error) {
    parentPort.postMessage({ type: "result", id, status: "throw", why: [String(error?.stack ?? error).slice(0, 500)] });
    continue;
  }
  parentPort.postMessage({ type: "result", id, status: why === null ? "skipped" : why.length > 0 ? "wrong" : "ok", why });
}
parentPort.postMessage({ type: "done" });
