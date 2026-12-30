// Tile coordinates are east, up, south. Heights are quantized independently
// at each level. A matching material or feature id alone is insufficient.
export function upperFace(vertices, top) {
  const [a, b, c] = vertices;
  const heights = vertices.map((v) => v[1]);
  return (
    heights.every((h) => Math.abs(h - top) < 0.016) &&
    Math.max(...heights) - Math.min(...heights) <= 0.012 &&
    (b[2] - a[2]) * (c[0] - a[0]) > (b[0] - a[0]) * (c[2] - a[2])
  );
}
