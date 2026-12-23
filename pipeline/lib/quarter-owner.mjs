// T0 ownership is half-open, unlike the closed coverage used by road
// validation. Keep the original millimetre comparisons and selection order.
// Each T0 side is under 128 m, so a tile touches at most four buckets.
export function quarterOwner(quarters) {
  const rows = new Map();
  const bucket = mm => Math.floor(mm / 128000);
  for (const quarter of quarters) {
    const [x0, y0, x1, y1] = quarter.rect;
    for (let j = bucket(y0); j <= bucket(y1); j++) {
      if (!rows.has(j)) rows.set(j, new Map());
      const row = rows.get(j);
      for (let i = bucket(x0); i <= bucket(x1); i++) {
        if (!row.has(i)) row.set(i, []);
        row.get(i).push(quarter);
      }
    }
  }
  return (east, north) => {
    const x = east * 1000, y = north * 1000;
    const candidates = rows.get(bucket(y))?.get(bucket(x));
    return candidates?.find(({ rect: [x0, y0, x1, y1] }) => x >= x0 && x < x1 && y >= y0 && y < y1);
  };
}
