// A row of parallel gables with short, paired steps in both eaves. Work in
// the supplied ridge frame for recognition only. Keep the surveyed corners
// unchanged, even when the opposing steps are slightly staggered.
export function offsetGables(ring, direction) {
  if (ring.length < 8) return null;
  const [u, v] = direction;
  const along = ([x, y]) => x * u + y * v;
  const across = ([x, y]) => y * u - x * v;
  const directions = ring.map((p, i) => {
    const q = ring[(i + 1) % ring.length];
    const dx = along(q) - along(p), dy = across(q) - across(p);
    // Allow slight departures from square corners in measured outlines.
    if (Math.abs(dy) <= 0.1 * Math.abs(dx)) return Math.sign(dx);
    if (Math.abs(dx) <= 0.1 * Math.abs(dy)) return 2 * Math.sign(dy);
    return 0;
  });
  // Surveyed eaves may have intermediate vertices. Count a run as one
  // eave when pairing steps, but keep every segment against the wall.
  const starts = directions.flatMap((d, i) =>
    Math.abs(d) === 1 && directions[(i + ring.length - 1) % ring.length] === d ? [] : [i]);
  const n = starts.length, wings = n / 4;
  if (n < 8 || n % 4) return null;
  const edges = starts.map(i => directions[i]);
  // The outside end goes down, between the two opposite runs of eaves.
  const start = edges.findIndex((d, i) => d === 1 && edges[(i + n - 1) % n] === -2 && edges[(i + n - 2) % n] === -1);
  if (start < 0) return null;
  const edge = i => edges[(start + n + i) % n];
  const base = ring.map(p => [...p, -1]);
  const corner = i => base[starts[(start + n + i) % n]];
  const peak = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0];
  const at = (x, y) => [x * u - y * v, x * v + y * u, 0];
  const row = [];
  for (let i = 0; i < wings; i++) {
    const k = 2 * i;
    if (edge(k) !== 1 || edge(-k - 2) !== -1 || Math.abs(edge(k + 1)) !== 2 || (i + 1 < wings && edge(-k - 3) !== -edge(k + 1))) return null;
    const a = corner(k), b = corner(k + 1), c = corner(-k - 2), d = corner(-k - 1);
    const width = across(d) - across(a);
    if (width <= 0 || Math.abs(across(c) - across(b) - width) > width * 0.1) return null;
    const left = peak(a, d), right = peak(b, c);
    const y = across(i === 0 ? left : i === wings - 1 ? right : peak(left, right));
    row.push({ a, b, c, d, width, left, right, y });
  }

  const facets = [];
  for (let i = 1; i < wings; i++) {
    const l = row[i - 1], r = row[i];
    const shift = r.y - l.y, width = Math.min(l.width, r.width);
    // Require both ridge lines to pass through the shared opening. A large
    // jog, a taper or widely separated steps need a different roof form.
    const xs = [l.b, l.c, r.a, r.d].map(along);
    if (Math.max(...xs) - Math.min(...xs) > width / 3 ||
        Math.max(across(l.b), across(r.a)) >= Math.min(l.y, r.y) ||
        Math.min(across(l.c), across(r.d)) <= Math.max(l.y, r.y) ||
        (across(r.a) - across(l.b)) * shift <= 0 || (across(r.d) - across(l.c)) * shift <= 0) return null;
    // Set both ridge tips back from the joint. Join them across the overlap
    // and run a valley from each re-entrant corner to the opposite peak.
    const setback = Math.max(width / 4, Math.abs(shift));
    const L = l.right = at(Math.min(...xs) - setback, l.y);
    const R = r.left = at(Math.max(...xs) + setback, r.y);
    if (shift > 0) facets.push([l.b, r.a, L], [L, r.a, R], [r.d, l.c, R], [R, l.c, L]);
    else facets.push([l.b, r.a, R], [L, l.b, R], [r.d, l.c, L], [R, r.d, L]);
  }
  function slope(a, b, tip, opposite) {
    for (let j = base.indexOf(a); base[j] !== b;) {
      const next = (j + 1) % base.length;
      facets.push([base[j], base[next], tip]);
      j = next;
    }
    facets.push([a, tip, opposite]);
  }
  for (const { a, b, c, d, left, right } of row) {
    if (along(right) <= along(left)) return null;
    slope(a, b, right, left);
    slope(c, d, left, right);
  }
  // Every interior edge is paired with its reverse. On a simple footprint,
  // positive winding throughout also rules out folded or overlapping seams.
  for (const [a, b, c] of facets) {
    if (!((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 1e-6)) return null;
  }
  return { facets, wings };
}
