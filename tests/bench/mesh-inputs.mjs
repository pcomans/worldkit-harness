// Review both survey constructors and callback domains when slice changes.
import { digest } from "../../pipeline/lib/file-inventory.mjs";
export { meshInputs } from "../../pipeline/lib/mesh-inputs.mjs";

export function captureSlice(source) {
  if (digest(source)!=="2fc5fce3b288eb96b84bdd14f036aabf0fb9c73d9187b69bbeb4eaaf3a4299cf")
    throw Error("Review slice.mjs mesh inputs before profiling");
  return source;
}
