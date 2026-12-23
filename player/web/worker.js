// One worker of web/workers.js. It is handed the compiled program, then one job at a time.
import start, { work } from "./player.js";

onmessage = async ({ data: program }) => {
  await start({ module_or_path: program });
  onmessage = ({ data: { job, bytes } }) => {
    let made;
    try {
      made = work(job, bytes);
    } catch (e) {
      // A trap leaves the program in an unknown state: let this worker go.
      if (e instanceof WebAssembly.RuntimeError) throw e;
      return postMessage({ why: String(e) });
    }
    postMessage({ made }, [made.buffer]);
  };
  postMessage({});
};
