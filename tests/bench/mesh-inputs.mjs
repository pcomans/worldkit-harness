// Review both survey constructors and callback domains when slice changes.
import { digest } from "../../pipeline/lib/file-inventory.mjs";
export { meshInputs } from "../../pipeline/lib/mesh-inputs.mjs";

export function captureSlice(source) {
  if (digest(source)!=="be66dc5e351bc10f75f0f1b0b1712a9238d77e923d077cfffb3e64c95c9094a2")
    throw Error("Review slice.mjs mesh inputs before profiling");
  return source;
}
