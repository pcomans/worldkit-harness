// Review both survey constructors and callback domains when slice changes.
import { digest } from "../../pipeline/lib/file-inventory.mjs";
export { meshInputs } from "../../pipeline/lib/mesh-inputs.mjs";

export function captureSlice(source) {
  if (digest(source)!=="32ba95d2d91fa6c7463ce0e70fbf9c4a6ebe71cc6c87f48d8fd96bb4a8e40818")
    throw Error("Review slice.mjs mesh inputs before profiling");
  return source;
}
