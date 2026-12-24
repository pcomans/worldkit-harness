// Review both survey constructors and callback domains when slice changes.
import { digest } from "../../pipeline/lib/file-inventory.mjs";
export { meshInputs } from "../../pipeline/lib/mesh-inputs.mjs";

export function captureSlice(source) {
  if (digest(source)!=="6e889d75bec397afb499b6a00e7a1f8d0f23145d74f068031e9cde9f82948a61")
    throw Error("Review slice.mjs mesh inputs before profiling");
  return source;
}
