// The player's hands off the drawing thread: its own program, running again in a few workers.
const HANDS = 3;
const waiting = [];
const idle = [];
let hired = 0;

export function away(program, job, bytes) {
  return new Promise((done, failed) => {
    waiting.push({ job, bytes, done, failed });
    if (!idle.length && hired < HANDS) hire(program);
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
    idle.push(hand);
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
    const { job, bytes } = (hand.task = waiting.shift());
    hand.postMessage({ job, bytes }, [bytes.buffer]);
  }
}
