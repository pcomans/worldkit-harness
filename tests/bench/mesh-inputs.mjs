// Review both survey constructors and callback domains when slice changes.
import { digest } from "../../pipeline/lib/file-inventory.mjs";
export { meshInputs } from "../../pipeline/lib/mesh-inputs.mjs";

export function captureSlice(source) {
  if (digest(source)!=="671743bcfaed0928174e68cecdf64382802216204f0dd9f4773badda45f28c09")
    throw Error("Review slice.mjs mesh inputs before profiling");
  return source;
}
