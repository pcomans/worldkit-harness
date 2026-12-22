// The marker a fixture writes beside a made-up place's place.json
// (tools/machine-lock.mjs MADE_UP): its build or deck derive is light and
// runs without the machine lock; a place without it is real.
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { MADE_UP } from "../../tools/machine-lock.mjs";

/** Marks the place in `dir` made up, naming the fixture `by` that wrote it. */
export const markMadeUp = (dir, by) => writeFileSync(join(dir, MADE_UP), `a made-up place, written by ${by}\n`);
