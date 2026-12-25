// Read only the class dimensions and default top profile rule. Every supplied line is built.
import { readFileSync, writeFileSync } from "node:fs";
const { BARRIER_CLASSES } = await import(
  process.env.R + "/pipeline/lib/classify.mjs"
);
const { barrierTops } = await import(
  process.env.R + "/pipeline/lib/barrier-tops.mjs"
);
const a = JSON.parse(readFileSync(process.argv[2]));
const out = {};
for (const [key, kind, line, samples] of a) {
  let ix = 0;
  const { height_m } = BARRIER_CLASSES[kind];
  // Each run ends with the map segment it is on.
  const runs = line.slice(1).flatMap((end, segment) =>
    barrierTops([line[segment], end], () => samples[ix++], height_m, key)
      .map((r) => [...r.line.flat(), r.height_m, segment]));
  if (ix !== samples.length)
    throw Error("sample mismatch " + key + " " + ix + " " + samples.length);
  out[key] = runs;
}
writeFileSync(process.argv[3], JSON.stringify(out));
