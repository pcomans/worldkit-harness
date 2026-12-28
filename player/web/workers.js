// The player's hands off the drawing thread: its own program, running again in a few workers.
const HANDS = 3;
// By touch: each may need 80 MB for a moment, and a page on a phone has little to spare.
const HANDS_TOUCH = 2;
// An idle hand keeps the memory it has. It is let go after this long.
const REST_MS = 2000;
const waiting = [];
const idle = [];
let hired = 0;

export function away(program, job, bytes, fingers) {
  return new Promise((done, failed) => {
    waiting.push({ job, bytes, fingers, done, failed });
    if (!idle.length && hired < (fingers ? HANDS_TOUCH : HANDS)) hire(program);
    share();
  });
}

function hire(program) {
  hired++;
  const hand = new Worker(new URL("worker.js", document.baseURI), { type: "module" });
  hand.onmessage = ({ data }) => {
    if (data.made) hand.task.done(data.made);
    else if (data.why) hand.task.failed(data.why);
    hand.task = null;
    // A program never gives memory back, and a page on a phone gets little: one large tile would hold
    // on to it for good. The next worker starts small.
    if (data.full) {
      hired--;
      hand.terminate();
      if (waiting.length) hire(program);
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
  // It never started, or broke down: the work it held is asked for again by whoever wanted it.
  hand.onerror = (e) => {
    const why = `a loading worker stopped: ${e.message ?? "it could not be loaded"}`;
    console.error(why);
    hired--;
    hand.terminate();
    if (hand.task) hand.task.failed(why);
    else for (const task of waiting.splice(0)) task.failed(why);
  };
  hand.postMessage(program);
}

function share() {
  while (waiting.length && idle.length) {
    const hand = idle.pop();
    clearTimeout(hand.rest);
    // The ground comes before what stands on it: a few large trees kept it waiting for seconds.
    const ground = waiting.findIndex(({ job }) => job !== "model");
    const [task] = waiting.splice(Math.max(ground, 0), 1);
    const { job, bytes, fingers } = (hand.task = task);
    hand.postMessage({ job, bytes, fingers }, [bytes.buffer]);
  }
}
