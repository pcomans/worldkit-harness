// One worker of web/workers.js. It is handed the compiled program, then one job at a time.
import start, { work } from "./player.js";

// Past this many bytes a worker is let go when its job is done.
const FULL = 48 << 20;

onmessage = async ({ data: program }) => {
  const { memory } = await start({ module_or_path: program });
  onmessage = ({ data: { job, bytes, fingers } }) => {
    let made;
    try {
      made = work(job, bytes, fingers);
      // It has been read: free it now, not when the browser gets to it.
      bytes.buffer.transfer(0);
    } catch (e) {
      // A trap leaves the program in an unknown state: let this worker go.
      if (e instanceof WebAssembly.RuntimeError) throw e;
      return postMessage({ why: String(e), full: memory.buffer.byteLength > FULL });
    }
    postMessage({ made, full: memory.buffer.byteLength > FULL }, made.map((piece) => piece.buffer));
  };
  postMessage({});
};
