// Review both survey constructors and callback domains when slice changes.
import { digest } from "../../pipeline/lib/file-inventory.mjs";
export { meshInputs } from "../../pipeline/lib/mesh-inputs.mjs";

export function captureSlice(source) {
  if (digest(source)!=="04b52e1276f1ff81f30c40055ed04d8a8105f688b0fd243c8ef35926b9caa81f")
    throw Error("Review slice.mjs mesh inputs before profiling");
  return source;
}
