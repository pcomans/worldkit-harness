// One worker thread of the build (lib/worker-pool.mjs): the tasks it runs.
// A task gets plain data and what the build shared by name, and returns
// plain data. Its console lines go back with its result, so the build's log
// reads the same however many workers there are.
import { format } from "node:util";
import { parentPort, receiveMessageOnPort } from "node:worker_threads";
import { brotliCompressSync } from "node:zlib";
import { nodeEchoes, nodeHits, openBoxes, openCloud } from "./lib/ground-hits.mjs";
import { openGate, readStretch } from "./lib/grade-gate-areas.mjs";
import { meshPlanned, traceBorders } from "./lib/slice.mjs";
import { cachedMesher, savedBand } from "./lib/mesh-window.mjs";
import { openSurface } from "./lib/shared-surface.mjs";
import { round3 } from "./lib/util.mjs";
import { finishTile, openTiles, standObjects } from "./lib/land-tiles.mjs";
import { openWalls, placedTile } from "./walls/placed-tile.mjs";
import { openScene, stockTile } from "./walls/transfer/tiles.mjs";

const shared = new Map(); // id -> { value, opened }

// What the build shared (worker-pool.mjs, share), made ready by `open` once per thread.
function sharedValue({ id, name }, open = (value) => value) {
  const entry = shared.get(id);
  if (!entry) throw new Error(`the ${name} is not shared with the workers now`);
  if (!Object.hasOwn(entry, "opened")) entry.opened = open(entry.value);
  return entry.opened;
}

// Stops this task until the build's own thread has answered.
function ask(question) {
  const bell = new Int32Array(new SharedArrayBuffer(4));
  parentPort.postMessage({ question, bell });
  Atomics.wait(bell, 0, 0);
  const { message } = receiveMessageOnPort(parentPort);
  if (message.failed) throw new Error("the build could not answer its worker");
  return message.value;
}

const tasks = {
  // The ground hits of one node of the survey's point cloud.
  readGround: ({ cloud, path, finer }) => nodeHits(sharedValue(cloud, openCloud), path, finer),
  // Every echo of one node over mapped rock.
  readEchoes: ({ cloud, path }) => nodeEchoes(sharedValue(cloud, openBoxes), path),
  // A band of the ground partition's rows.
  cutBand: ({ job, place }) => savedBand(place, job),
  // The borders of some quarters.
  traceBorders: ({ jobs, tiling }) => jobs.map((job) => traceBorders(job, sharedValue(tiling))),
  // One tile's ground: { built (slice.mjs meshPlanned), seconds, events
  // (each window read or meshed, for the build's observer) }.
  meshTile({ job, tiling, surface, place, signed }) {
    const started = performance.now();
    const events = [];
    const mesher = cachedMesher(place, { lookup: signed ? (name, key) => ask({ name, key }) : undefined, observe: (event) => events.push(event) });
    const built = meshPlanned(job, sharedValue(tiling), sharedValue(surface, openSurface), mesher);
    return { built, events, seconds: round3((performance.now() - started) / 1000) };
  },
  // A stretch of the shipped roads (grade-gate-areas.mjs).
  readRoads: ({ gate, stretch }) => readStretch(sharedValue(gate, openGate), stretch),
  // One tile for the wall fitter, and with its fitted walls and ground.
  stockTile: ({ scene, dst, row }) => stockTile(sharedValue(scene, openScene), dst, row),
  placeWalls: ({ placement, ...tile }) => placedTile(sharedValue(placement, openWalls), tile),
  // Street objects on the ground of one level 1 tile and of the quarters in it.
  standObjects,
  // One tile of the land with its buildings and street objects, as the game reads it.
  finishTile: ({ land, ...tile }) => finishTile(sharedValue(land, openTiles), tile),
  compressedSize: ({ glb }) => brotliCompressSync(glb).length,
};

let log = [];
for (const level of ["log", "warn", "error"]) console[level] = (...args) => log.push([level, format(...args)]);

parentPort.on("message", async ({ share, drop, value, task, data }) => {
  if (share) {
    shared.set(share, { value });
    return;
  }
  if (drop) {
    shared.delete(drop);
    return;
  }
  log = [];
  let result;
  try {
    result = { value: await tasks[task](data), log };
  } catch (error) {
    result = { error, log };
  }
  parentPort.postMessage(result);
});
