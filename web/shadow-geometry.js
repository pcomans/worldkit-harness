// All tile surfaces currently cast solid, double-sided PCF shadows. Only the
// positions and winding matter in the depth pass. Pack them off the main thread.
export function shadowGeometry(parts) {
  let floats = 0,
    indices = 0;
  for (const part of parts) {
    floats += part.position.length;
    indices += part.index.length;
  }
  const position = new Float32Array(floats);
  const index = floats / 3 < 65536 ? new Uint16Array(indices) : new Uint32Array(indices);
  let offset = 0,
    cursor = 0;
  for (const part of parts) {
    position.set(part.position, offset);
    const base = offset / 3;
    for (let i = 0; i < part.index.length; i++) index[cursor++] = base + part.index[i];
    offset += part.position.length;
  }
  return { position, index };
}
