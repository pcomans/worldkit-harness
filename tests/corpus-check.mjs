// The boolean corpus (docs/CORPUS.md): recorded inputs of the build's
// polygon operations, run through the production code and judged without a
// polygon library. A corpus file (.json or .json.gz) holds either calls,
// { cases: [{ id, op, args }] } with op "intersect" as booleans.mjs takes
// it, or ground cells, { cases: [{ id,
// i, j, g, clipPiece, layers }] } with cellRegions' arguments
// (ground-partition.mjs). runCorpus runs files in worker threads and counts
// a case that gives no result within hangMs as a hang.

import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { basename } from "node:path";
import { Worker } from "node:worker_threads";
import { gunzipSync } from "node:zlib";

import { intersect } from "../pipeline/lib/booleans.mjs";
import { area, rectangle, signedRingArea } from "../pipeline/lib/geometry.mjs";
import { tileCellAlone } from "../pipeline/lib/ground-partition.mjs";
import { areaSlack, booleanErrors, unionArea } from "./area-check.mjs";

export function readCorpus(file) {
  const bytes = readFileSync(file);
  return JSON.parse((file.endsWith(".gz") ? gunzipSync(bytes) : bytes).toString("utf8"));
}

// One intersect call: its result must pass booleanErrors and come out the
// same twice.
function checkCall({ op, args }) {
  const result = intersect(...args);
  const why = booleanErrors(op, args, result);
  if (JSON.stringify(intersect(...args)) !== JSON.stringify(result)) why.push("not deterministic");
  return why;
}

// One ground cell, cut, tiled and checked as the build does it alone
// (tileCellAlone): its tiling check must pass, it must come out the same
// twice, and in each terrain triangle its regions, before snapping, must
// tile the triangle's part of the clip polygon (the regions' areas add up
// to it, together they cover no more, and none reaches outside it) and
// each layer must show the area precedence gives it: with U_k the first k
// layers' polygons and T the triangle's part of the clip polygon, layer k
// shows m(U_k ∩ T) − m(U_k−1 ∩ T), m being unionArea's measure.
function checkCell({ i, j, g, clipPiece, layers }) {
  const why = [];
  const cell = tileCellAlone(i, j, g, clipPiece, layers);
  if (!cell.ok) why.push("its regions do not tile the cell");
  if (JSON.stringify(tileCellAlone(i, j, g, clipPiece, layers)) !== JSON.stringify(cell)) why.push("not deterministic");
  const cellRect = rectangle(i * g, j * g, (i + 1) * g, (j + 1) * g);
  const shapes = layers.map((layer) => (layer.whole ? [cellRect] : layer.polygons.map((polygon) => [polygon])));
  for (const { which, offset, regions, uncut } of cell.pieces) {
    const toMetres = (polygons) => polygons.map((polygon) => polygon.map((ring) => ring.map(([x, y]) => [(x + offset[0]) / 1000, (y + offset[1]) / 1000])));
    const T = toMetres(uncut);
    const whole = area(T);
    const parts = regions.map(({ id, polygons }) => ({ id, shape: toMetres(polygons) }));
    const signed = (shape) => shape.flat().reduce((sum, ring) => sum + signedRingArea(ring), 0);
    const sum = parts.reduce((total, { shape }) => total + signed(shape), 0);
    const slack = areaSlack(whole);
    const near = (a, b) => Math.abs(a - b) <= slack;
    if (!near(sum, whole)) why.push(`triangle ${which}: regions add up to ${sum} m², its part of the clip polygon is ${whole} m²`);
    const all = parts.map(({ shape }) => shape);
    if (!near(unionArea(all), sum)) why.push(`triangle ${which}: regions overlap`);
    if (!near(unionArea([...all, T]), whole)) why.push(`triangle ${which}: regions reach outside its part of the clip polygon`);
    const inT = (shapesBelow) => (shapesBelow.length === 0 ? 0 : unionArea(shapesBelow) + whole - unionArea([...shapesBelow, T]));
    let below = [];
    let previous = 0;
    for (const [index, layer] of layers.entries()) {
      below = [...below, ...shapes[index]];
      const covered = inT(below);
      const shown = signed(parts.find((part) => part.id === layer.id)?.shape ?? []);
      if (!near(shown, covered - previous)) why.push(`triangle ${which}: ${layer.id} shows ${shown} m², precedence gives ${covered - previous} m²`);
      previous = covered;
    }
  }
  return why;
}

// Checks one case: the reasons it is wrong, [] when it is right, or null
// for a call of an operation the build no longer makes ("union" and
// "difference" calls, kept in the full corpus only).
export function checkCase(corpusCase) {
  if (!("op" in corpusCase)) return checkCell(corpusCase);
  return corpusCase.op === "intersect" ? checkCall(corpusCase) : null;
}

// A hang is a case that does not end. The slowest case (cells-fuzz-870)
// takes 16 to 23 s on a busy machine (npm test runs its files side by
// side), so a guard of 20 s failed main once. Two minutes is several times
// any case under load, and still ends a real hang.
const HANG_MS = 120_000;

// Runs every case of the files, `workers` files at a time, each file in a
// worker thread (corpus-worker.mjs). Returns { cases, skipped, failures: [{ file, id,
// status: "wrong" | "throw" | "hang", why }] }. A hang kills the worker; the
// file resumes at the next case.
export async function runCorpus(files, { hangMs = HANG_MS, workers = Math.max(1, availableParallelism() - 1) } = {}) {
  const failures = [];
  let [cases, skipped] = [0, 0];
  const runFile = (file) => new Promise((resolve) => {
    const from = (start) => {
      const worker = new Worker(new URL("./corpus-worker.mjs", import.meta.url), { workerData: { file, start } });
      let [current, timer, done] = [{ index: start, id: null }, null, false];
      const finish = (next) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        worker.terminate();
        if (next == null) resolve();
        else from(next);
      };
      const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          failures.push({ file: basename(file), id: current.id, status: "hang", why: [`no result in ${hangMs} ms`] });
          finish(current.index + 1);
        }, hangMs);
      };
      worker.on("message", (message) => {
        if (message.type === "begin") {
          current = message;
          arm();
        } else if (message.type === "result") {
          if (message.status === "skipped") skipped += 1;
          else cases += 1;
          if (message.status !== "ok" && message.status !== "skipped") failures.push({ file: basename(file), id: message.id, status: message.status, why: message.why });
        } else if (message.type === "done") finish(null);
      });
      worker.on("error", (error) => {
        failures.push({ file: basename(file), id: current.id, status: "throw", why: [`worker: ${error.message}`] });
        finish(current.index + 1);
      });
      arm();
    };
    from(0);
  });
  const queue = [...files];
  await Promise.all(Array.from({ length: Math.min(workers, queue.length) }, async () => {
    while (queue.length > 0) await runFile(queue.shift());
  }));
  return { cases, skipped, failures };
}
