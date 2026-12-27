// Review both survey constructors and callback domains when slice changes.
import { digest } from "../../pipeline/lib/file-inventory.mjs";
export { meshInputs } from "../../pipeline/lib/mesh-inputs.mjs";

export function captureSlice(source) {
  if (digest(source)!=="b3c2a771ba1c4f69f1f7e036104a8390b9da110b855d23d857c980cca7440978")
    throw Error("Review slice.mjs mesh inputs before profiling");
  return source;
}
