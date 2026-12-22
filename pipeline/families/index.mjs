// The families (docs/FAMILIES.md): every family this harness has, by
// name. A member file names one of them; a place keeps no registry.
// Each family exports name, version, readConfig and generate
// (pipeline/families/housing.mjs says what each takes and returns).

import * as housing from "./housing.mjs";

export const FAMILIES = new Map([housing].map((family) => [family.name, family]));
