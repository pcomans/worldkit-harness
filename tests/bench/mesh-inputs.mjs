// Review both survey constructors and callback domains when slice changes.
import { digest } from "../../pipeline/lib/file-inventory.mjs";
export { meshInputs } from "../../pipeline/lib/mesh-inputs.mjs";

export function captureSlice(source) {
  if (digest(source)!=="c56cf9f92158ffeed6eec5bcdd2072e30dd0f2222a660be5591a4ee5d776ff3f")
    throw Error("Review slice.mjs mesh inputs before profiling");
  return source;
}
