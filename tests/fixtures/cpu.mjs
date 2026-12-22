// A monotonic clock and cumulative counters for the lock and Gate drivers.
// Each supplied busy count describes one interval of 100000 ticks.
export function fakeCpu(...busy) {
  let ms = 0, user = 0, idle = 0, baseline = true;
  return {
    now: () => ms,
    sleep: async (delay) => { ms += delay; },
    read: () => {
      if (!baseline) {
        const ticks = busy.shift() ?? 0;
        user += ticks;
        idle += 100000 - ticks;
      }
      baseline = false;
      return [{ times: { user, nice: 0, sys: 0, irq: 0, idle } }];
    },
  };
}
