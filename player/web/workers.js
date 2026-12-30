// The page and its workers share the phone's memory limit. Charge until Rust has read the
// result, including time waiting for a frame on the main thread.
const ROOM = 200 << 20;
const REST_MS = 2000;
const waiting = [];
const idle = [];
let hired = 0, reserved = 0;

// These are estimates, not upper bounds on decompression. Large tiles measured 60–80 MiB
// for 1–2 MiB of input. A 5 MiB landmark also sent back over 40 MiB of meshes and solids.
function cost(job, size) {
  return (64 << 20) + size * (job.startsWith("tile") ? 24 : 12);
}

export function away(program, job, bytes, fingers, ticket, first = false) {
  return new Promise((done, failed) => {
    const charge = fingers ? cost(job, bytes.byteLength) : 0;
    if (charge > ROOM) {
      failed(`${job}: ${bytes.byteLength} bytes need an estimated ${charge} bytes, worker budget is ${ROOM}`);
      bytes.buffer.transfer(0);
      return;
    }
    Object.assign(ticket, { program, job, bytes, fingers, done, failed, charge, first });
    waiting.push(ticket);
    share();
  });
}

// Called on success, error or cancellation. A running job still owns its memory until it replies.
export function release(ticket) {
  const index = waiting.indexOf(ticket);
  if (index >= 0) {
    waiting.splice(index, 1);
    ticket.bytes.buffer.transfer(0);
  } else if (ticket.running) {
    ticket.cancelled = true;
    return;
  } else if (ticket.charged) {
    reserved -= ticket.charge;
    ticket.charged = false;
  }
  share();
}

function finish(task, data) {
  task.running = false;
  if (task.cancelled) {
    for (const piece of data.made ?? []) piece.buffer.transfer(0);
    release(task);
  } else if (data.made) task.done(data.made);
  else task.failed(data.why);
}

function hire(program) {
  // This file lies in snippets/<crate>/web/ of the program's folder. The worker must be of the same build.
  const hand = new Worker(new URL("../../../worker.js", import.meta.url), { type: "module" });
  hired++;
  hand.onmessage = ({ data }) => {
    if (hand.task) finish(hand.task, data);
    hand.task = null;
    // A worker keeps the largest heap it has ever needed.
    if (data.full) {
      hired--;
      hand.terminate();
    } else {
      idle.push(hand);
      hand.rest = setTimeout(() => {
        idle.splice(idle.indexOf(hand), 1);
        hired--;
        hand.terminate();
      }, REST_MS);
    }
    share();
  };
  hand.onerror = (e) => {
    const why = `a loading worker stopped: ${e.message ?? "it could not be loaded"}`;
    console.error(why);
    clearTimeout(hand.rest);
    const index = idle.indexOf(hand);
    if (index >= 0) idle.splice(index, 1);
    hired--;
    hand.terminate();
    if (hand.task) finish(hand.task, { why });
    else for (const task of waiting.splice(0)) {
      task.bytes.buffer.transfer(0);
      task.failed(why);
    }
    share();
  };
  hand.postMessage(program);
}

function share() {
  while (waiting.length) {
    // The opening waits for the shared facade files and its own trees. After it come the simplest
    // buildings, a few milliseconds each. Serve those in order, then the ground, then the remaining models. Keep the same memory limit for all.
    const first = waiting.findIndex(task => task.first);
    const index = first >= 0 ? first : Math.max(0, waiting.findIndex(({ job }) => job !== "model"));
    const task = waiting[index];
    if (reserved + task.charge > ROOM) return;
    if (!idle.length) {
      if (hired < (task.fingers ? 2 : 3)) hire(task.program);
      return;
    }
    const hand = idle.pop();
    clearTimeout(hand.rest);
    waiting.splice(index, 1);
    reserved += task.charge;
    task.running = task.charged = true;
    hand.task = task;
    const { job, bytes, fingers } = task;
    hand.postMessage({ job, bytes, fingers }, [bytes.buffer]);
  }
}
