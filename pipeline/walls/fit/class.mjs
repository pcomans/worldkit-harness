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
  const runs = barrierTops(
    line,
    () => samples[ix++],
    BARRIER_CLASSES[kind].height_m,
    key,
  );
  if (ix !== samples.length)
    throw Error("sample mismatch " + key + " " + ix + " " + samples.length);
  out[key] = runs.map((r) => [...r.line.flat(), r.height_m]);
}
writeFileSync(process.argv[3], JSON.stringify(out));
