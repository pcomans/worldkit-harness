// Bound the framebuffer even when the window spans a high-DPI display.
export function pixelRatio(width, height, dpr) {
  return Math.min(dpr, 1.5, Math.sqrt((1920 * 1080) / (width * height)));
}

// Keep the browser's animation callback free to service input and streaming
// while WebGPU finishes the previous frame. WebGL uses the time limit alone.
export function frameBudget(queue, fail) {
  let busy = false;
  let last = -Infinity;
  return {
    due(now, active) {
      // Allow for the browser rounding a 60 Hz timestamp.
      return !busy && now - last >= (active ? 1000 / 60 - 0.5 : 200);
    },
    submitted(now) {
      last = now;
      if (!queue) return;
      busy = true;
      queue.onSubmittedWorkDone().then(() => {
        busy = false;
      }, fail);
    },
  };
}
