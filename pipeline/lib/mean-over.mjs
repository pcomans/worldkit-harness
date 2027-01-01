/**
 * mean(lon, lat, size) over cells `rate` a degree, counted from 90° N and 180° W, whose middles lie `middle` of a cell
 * in: { height (m, of the land there), water: 1 sea or 0 }. One place and size gives one answer, whichever tile asks.
 */
export function meanOver(cell, rate, middle) {
  return (lon, lat, size) => {
    const [y, x] = [(90 - lat) * rate - middle, (lon + 180) * rate - middle], half = Math.max(1, (size * rate) / 2);
    let [all, land, sum] = [0, 0, 0];
    for (let r = Math.ceil(y - half); r <= y + half; r += 1) for (let c = Math.ceil(x - half); c <= x + half; c += 1) {
      // Nearer cells count for more, so the land changes evenly from one point to the next.
      const weight = (1 - Math.abs(r - y) / half) * (1 - Math.abs(c - x) / half);
      if (!(weight > 0)) continue;
      const [height, sea] = cell(r, c);
      all += weight;
      land += weight * (1 - sea);
      sum += weight * (1 - sea) * height;
    }
    return land * 2 > all ? { height: sum / land, water: 0 } : { height: 0, water: 1 };
  };
}
