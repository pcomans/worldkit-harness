// The triangles the road gate reads (docs/GRADING.md, The gate on the
// shipped road), held packed: a city's level-0 ground is millions of them,
// and as objects (a triangle, its corners, three points) they fill the
// build's heap while the tiles are made. A triangle is made an object only
// while it is read, a stretch at a time (grade-gate-areas.mjs).

const CHUNK = 65536;

/** Triangles { key, corners: [[east, north, height] × 3] } in the order
 * pushed, every coordinate as given: `push`, `length`, `at(k)`. */
export class TriangleStore {
  #coordinates = [];
  #keys = [];
  #names = [];
  #ids = new Map();
  length = 0;

  push({ key, corners }) {
    const n = this.length % CHUNK;
    if (n === 0) {
      this.#coordinates.push(new Float64Array(9 * CHUNK));
      this.#keys.push(new Uint32Array(CHUNK));
    }
    if (!this.#ids.has(key)) this.#ids.set(key, this.#names.push(key) - 1);
    this.#keys.at(-1)[n] = this.#ids.get(key);
    const to = this.#coordinates.at(-1);
    for (let c = 0; c < 3; c += 1) for (let axis = 0; axis < 3; axis += 1) to[9 * n + 3 * c + axis] = corners[c][axis];
    this.length += 1;
    return this.length;
  }

  at(k) {
    const [from, n] = [this.#coordinates[Math.floor(k / CHUNK)], 9 * (k % CHUNK)];
    const corner = (c) => [from[n + 3 * c], from[n + 3 * c + 1], from[n + 3 * c + 2]];
    return { key: this.#names[this.#keys[Math.floor(k / CHUNK)][k % CHUNK]], corners: [corner(0), corner(1), corner(2)] };
  }
}
