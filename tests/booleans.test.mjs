import assert from "node:assert/strict";
import test from "node:test";

import { ClipType, FillRule, PolyTree64, booleanOp, booleanOpWithPolyTree, isPositive } from "clipper2-ts";

import { clipPaths, polygonsOf } from "../pipeline/lib/booleans.mjs";

// How clipPaths reads Clipper's tree (booleans.mjs, polygonsOf): by each
// ring's orientation, since clipper2-ts nests rings by a containment test
// and calls a ring a hole by its depth alone. These tests pin the
// library's behaviour both ways (a counter-clockwise ring at a hole's
// depth, a clockwise one at an outer's), so an upgrade that changes either
// fails here.

const paths = (rings) => rings.map((ring) => ring.map(([x, y]) => ({ x, y })));
const doubled = (ring) => ring.reduce((sum, p, k) => {
  const q = ring[(k + 1) % ring.length];
  return sum + Number(p.x) * Number(q.y) - Number(q.x) * Number(p.y);
}, 0);

// The cell of tests/ground-partition.test.mjs's "one layer's polygons
// meeting under a millimetre from a cell's corner" as Clipper got it: the
// cell's south-east triangle (a metre at 2³⁶ units) cut by two thin
// triangles of one layer that share an edge.
const CELL = paths([[[0, 0], [68719476736, 0], [68719476736, 68719476736]]]);
const LAYER = paths([
  [[5177433035678, 68719476736], [5098119750686, 68719476736], [70059800170, 1439937765], [68198732978, 0]],
  [[70059800170, 1439937765], [-153388521005, 0], [68198732978, 0]],
]);

test("clipper2-ts nests one of two touching pieces of a region in the other, counter-clockwise at a hole's depth", () => {
  const tree = new PolyTree64();
  booleanOpWithPolyTree(ClipType.Intersection, CELL, LAYER, tree, FillRule.NonZero);
  assert.equal(tree.count, 1);
  const outer = tree.child(0);
  assert.ok(isPositive(outer.poly));
  assert.equal(outer.count, 1, "the library no longer nests the piece: revisit booleans.mjs, polygonsOf");
  const nested = outer.child(0);
  assert.equal(nested.isHole, true);
  assert.ok(isPositive(nested.poly), "the nested ring is counter-clockwise, an outer ring");
  assert.equal(nested.count, 0);
});

test("clipPaths reads the nested counter-clockwise ring as a polygon of its own, keeping the region's area", () => {
  const polygons = clipPaths(ClipType.Intersection, CELL, LAYER);
  assert.equal(polygons.length, 2);
  for (const polygon of polygons) {
    assert.equal(polygon.length, 1, "no holes");
    assert.ok(isPositive(polygon[0]));
  }
  const flat = booleanOp(ClipType.Intersection, CELL, LAYER, FillRule.NonZero);
  assert.equal(polygons.flat().reduce((sum, ring) => sum + doubled(ring), 0), flat.reduce((sum, ring) => sum + doubled(ring), 0));
});

// A difference the build made (the first far level of a noisy place): a
// partition cell's triangle less three road ribbon parts that leave none of
// it, but for a sliver of about 3 square micrometres Clipper returns
// clockwise, at the top of the tree.
const SLIVER = {
  subject: paths([[[0, 0], [274877906944, 274877906944], [0, 274877906944]]]),
  clip: paths([
    [[195055725044, 184344457775], [-182840650228, 19421679057], [-174364577190, 0], [275507939479, 0]],
    [[693550454465, 274877906944], [-97971822673, 274877906944], [67403727826, 0], [236663910487, 0]],
    [[6107537408, 101883068416], [-97971822673, 274877906944], [-101338904650, 274877906944], [-182840650228, 19421679057]],
  ]),
};

test("clipper2-ts returns a turned-over sliver clockwise at the top of its tree (the mirror case), and clipPaths keeps it as a polygon of its own", () => {
  const tree = new PolyTree64();
  booleanOpWithPolyTree(ClipType.Difference, SLIVER.subject, SLIVER.clip, tree, FillRule.NonZero);
  assert.equal(tree.count, 1, "the library no longer returns the sliver: revisit booleans.mjs, polygonsOf");
  assert.equal(isPositive(tree.child(0).poly), false, "the sliver is no longer clockwise: revisit booleans.mjs, polygonsOf");
  assert.equal(tree.child(0).count, 0);
  const polygons = clipPaths(ClipType.Difference, SLIVER.subject, SLIVER.clip);
  assert.deepEqual(polygons, [[tree.child(0).poly]]);
  assert.ok(Math.abs(doubled(polygons[0][0])) / 2 / 2 ** 72 < 1e-11, "a few square micrometres");
});

// An intersection the build made (a ground cell of the joined place on
// the ellipsoid frame, 2026-12-05; tests/corpus/cells-lost-hole.json.gz):
// a terrain triangle's free part, holding a road's sliver as a clockwise
// hole that touches its outer ring, cut by an area. Clipper returns the
// hole at the top of its tree, not under its outer.
const LOST_HOLE = {
  subject: paths([[[58795925368,191232198561],[106352979389,141626824762],[59140464147,191560229427],[82876929801,214003286414],[22156853374,274877906944],[0,274877906944],[0,134864091946]],[[58795925368,191232198561],[59140464147,191560229427],[106352979319,141626824836]],[[274877906944,274877906944],[216278318382,274877906944],[229956531446,261164880235],[245587770232,245587770232]]]),
  clip: paths([[[244903059193,149254215589],[370511484763,274877906944],[-77998824653,274877906944],[-63658254186,260614120062],[106352979319,141626824836],[185610885243,89760567949]]]),
};

test("clipper2-ts returns a hole that touches its outer ring at the top of its tree, and clipPaths makes it that outer's hole", () => {
  const tree = new PolyTree64();
  booleanOpWithPolyTree(ClipType.Intersection, LOST_HOLE.subject, LOST_HOLE.clip, tree, FillRule.NonZero);
  const top = Array.from({ length: tree.count }, (_, index) => tree.child(index));
  assert.equal(top.filter((child) => !isPositive(child.poly)).length, 1, "the library no longer leaves the hole at the top: revisit booleans.mjs, polygonsOf");
  const polygons = clipPaths(ClipType.Intersection, LOST_HOLE.subject, LOST_HOLE.clip);
  assert.ok(polygons.every((polygon) => isPositive(polygon[0])), "every polygon's outer ring counter-clockwise");
  assert.deepEqual(polygons.map((polygon) => polygon.map((ring) => ring.length)).sort(), [[4], [8, 3]].sort());
  const flat = booleanOp(ClipType.Intersection, LOST_HOLE.subject, LOST_HOLE.clip, FillRule.NonZero);
  assert.equal(polygons.flat().reduce((sum, ring) => sum + doubled(ring), 0), flat.reduce((sum, ring) => sum + doubled(ring), 0));
});

// A tree as Clipper's: { poly, count, child(index) }.
const node = (ring, ...children) => ({ poly: ring && paths([ring])[0], count: children.length, child: (index) => children[index] });
const SQUARE = [[0, 0], [100, 0], [100, 100], [0, 100]];
const clockwise = (ring) => [...ring].reverse();
const shift = (ring, dx, dy) => ring.map(([x, y]) => [x + dx, y + dy]);

test("polygonsOf reads a ring at a hole's depth by its orientation, and one at an outer's depth as a polygon whatever its orientation", () => {
  const big = SQUARE.map(([x, y]) => [x * 10, y * 10]);
  const hole = clockwise(shift(SQUARE, 100, 100));
  const touching = shift(SQUARE, 500, 100); // counter-clockwise at a hole's depth
  const holeOfTouching = clockwise(shift(SQUARE.map(([x, y]) => [x / 4, y / 4]), 530, 130));
  const island = shift(SQUARE.map(([x, y]) => [x / 4, y / 4]), 130, 130);
  const turned = clockwise(shift(SQUARE.map(([x, y]) => [x / 4, y / 4]), 160, 160)); // clockwise in a hole
  const polygons = polygonsOf(node(null, node(big, node(hole, node(island), node(turned)), node(touching, node(holeOfTouching))), node(clockwise(shift(SQUARE, 2000, 0)))));
  const rings = (polygon) => polygon.map((ring) => ring.map(({ x, y }) => [x, y]));
  assert.deepEqual(polygons.map(rings), [[island], [turned], [touching, holeOfTouching], [big, hole], [clockwise(shift(SQUARE, 2000, 0))]]);
});

test("polygonsOf makes a clockwise ring at the top of the tree whose inside lies in a polygon that polygon's hole (touching its outline counts; not via one of its holes), and keeps one whose inside lies in none as a polygon of its own", () => {
  const big = SQUARE.map(([x, y]) => [x * 10, y * 10]);
  const hole = clockwise(shift(SQUARE.map(([x, y]) => [x * 3, y * 3]), 100, 100)); // 100..400
  const island = shift(SQUARE, 200, 200); // in big's hole
  const inIsland = clockwise(shift(SQUARE.map(([x, y]) => [x / 2, y / 2]), 200, 200)); // two sides on island's
  const inBig = clockwise(shift(SQUARE, 600, 600));
  const touching = clockwise(shift(SQUARE, 900, 0)); // two sides on big's outline
  const alone = clockwise(shift(SQUARE, 2000, 0));
  const polygons = polygonsOf(node(null, node(big, node(hole, node(island))), node(inIsland), node(inBig), node(touching), node(alone)));
  const rings = (polygon) => polygon.map((ring) => ring.map(({ x, y }) => [x, y]));
  assert.deepEqual(polygons.map(rings), [[island, inIsland], [big, hole, inBig, touching], [alone]]);
});

test("polygonsOf finds a clockwise U's inside in its legs, not in its mouth: a polygon standing in the mouth does not take the U as its hole, from any starting vertex", () => {
  // Opening downward: legs x 0..30 and 70..100 from y 0, the bar y 70..100.
  // The line between its two lowest heights (y 35) crosses it four times;
  // between the 2nd and 3rd crossings lies the mouth, outside the U, inside
  // the square (tests/booleans.test.mjs; the review of 667d0241).
  const u = clockwise([[0, 0], [30, 0], [30, 70], [70, 70], [70, 0], [100, 0], [100, 100], [0, 100]]);
  const mouth = [[40, 10], [60, 10], [60, 60], [40, 60]];
  const rings = (polygon) => polygon.map((ring) => ring.map(({ x, y }) => [x, y]));
  for (let start = 0; start < u.length; start += 1) {
    const turned = [...u.slice(start), ...u.slice(0, start)];
    assert.deepEqual(polygonsOf(node(null, node(mouth), node(turned))).map(rings), [[mouth], [turned]], `starting at vertex ${start}`);
  }
});

test("polygonsOf refuses a clockwise ring at the top of the tree whose inside lies in two polygons (they would overlap)", () => {
  const big = SQUARE.map(([x, y]) => [x * 10, y * 10]);
  const overlapping = shift(SQUARE, 300, 300);
  const inBoth = clockwise(shift(SQUARE.map(([x, y]) => [x / 2, y / 2]), 320, 320));
  assert.throws(() => polygonsOf(node(null, node(big), node(overlapping), node(inBoth))), /\(bounds x 0\.000000005\.\.0\.000000005, y 0\.000000005\.\.0\.000000005 m from the frame's corner\) lies in 2 polygons/);
});

test("on random touching pieces clipper2-ts still nests counter-clockwise rings at a hole's depth, and clipPaths keeps every area", () => {
  // Fans of thin triangles around a point near a unit cell's corner, with a
  // real hole and island every third trial (an independent re-check's
  // fuzz). Seed 7 nests 140 in its 20 000 trials.
  let state = 7;
  const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
  let ccwAtHoleDepth = 0;
  const visit = (parent, depth) => {
    for (let index = 0; index < parent.count; index += 1) {
      const child = parent.child(index);
      if (depth % 2 === 1 && isPositive(child.poly)) ccwAtHoleDepth += 1;
      visit(child, depth + 1);
    }
  };
  const cell = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }];
  for (let trial = 0; trial < 20000; trial += 1) {
    const [cx, cy] = [Math.round(random() * 4000), Math.round(random() * 4000)];
    const n = 2 + Math.floor(random() * 5);
    const angles = Array.from({ length: n + 1 }, () => random() * 6.283).sort((a, b) => a - b);
    const radius = 2 + random() * 400000;
    const ends = angles.map((t) => ({ x: Math.round(cx + radius * (0.3 + random()) * Math.cos(t)), y: Math.round(cy + radius * (0.3 + random()) * Math.sin(t)) }));
    const subject = Array.from({ length: n }, (_, k) => {
      const triangle = [{ x: cx, y: cy }, ends[k], ends[k + 1]];
      return doubled(triangle) < 0 ? triangle.reverse() : triangle;
    });
    if (trial % 3 === 0) subject.push(...paths([[[-2000, -2000], [6000, -2000], [6000, 6000], [-2000, 6000]], [[0, 0], [0, 4000], [4000, 4000], [4000, 0]]]));
    const type = trial % 4 < 2 ? ClipType.Intersection : ClipType.Difference;
    const clip = type === ClipType.Difference || trial % 2 ? [cell] : paths([[[-8000, -8000], [8000, -8000], [8000, 8000], [-8000, 8000]]]);
    const tree = new PolyTree64();
    booleanOpWithPolyTree(type, subject, clip, tree, FillRule.NonZero);
    visit(tree, 0);
    const polygons = clipPaths(type, subject, clip);
    for (const [, ...holes] of polygons) for (const hole of holes) assert.ok(!isPositive(hole), `trial ${trial}: a hole counter-clockwise`);
    const flat = booleanOp(type, subject, clip, FillRule.NonZero);
    assert.equal(polygons.flat().reduce((sum, ring) => sum + doubled(ring), 0), flat.reduce((sum, ring) => sum + doubled(ring), 0), `trial ${trial}: area`);
  }
  assert.equal(ccwAtHoleDepth, 140, "the library nests differently: revisit booleans.mjs, polygonsOf");
});
