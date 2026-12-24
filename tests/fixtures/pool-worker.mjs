// A worker for the pool's own tests: each task waits as long as it is told,
// so the test decides which finishes first.
import { parentPort, receiveMessageOnPort } from "node:worker_threads";

parentPort.on("message", ({ task, data }) => {
  if (!task) return;
  if (task === "die") process.exit(3);
  if (task === "exhaust") for (const held = []; ;) held.push(new Array(1e6).fill(held.length));
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, data.ms ?? 0);
  if (task === "fail") return parentPort.postMessage({ error: new Error(data.why), log: data.log ?? [] });
  let value = data.k;
  if (task === "ask") {
    const bell = new Int32Array(new SharedArrayBuffer(4));
    parentPort.postMessage({ question: { k: data.k }, bell });
    Atomics.wait(bell, 0, 0);
    value = receiveMessageOnPort(parentPort).message.value;
  }
  parentPort.postMessage({ value, log: [] });
});
