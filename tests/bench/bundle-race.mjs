// A separate isolate shares only the import directory and a test barrier.
import { parentPort, workerData } from "node:worker_threads";
import { windowReader } from "../../pipeline/lib/window-bundles.mjs";

const {root,runtime,publicKey,files,gate,entry,at} = workerData;
const read = windowReader({
  root,runtime,publicKey,minimum:2,now:()=>50,report:()=>{},
  fetch(path) {
    if (path.startsWith(at)) {
      parentPort.postMessage("ready");
      if (Atomics.wait(gate,0,0,10000)==="timed-out") throw Error("Worker barrier timeout");
    }
    return Buffer.from(files.get(path));
  }
});
try {
  parentPort.postMessage(read(entry.name,entry.key)?.toString());
} catch (error) {
  parentPort.postMessage(error.message);
}
