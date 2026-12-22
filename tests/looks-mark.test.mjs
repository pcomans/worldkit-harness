// Marking the target building in a street photo by geometry (PHP-373): from the photo's pose (pano position, heading, tilt,
// fov) and the building's outline, the two side edges of the building in the image, drawn as two lines with everything
// outside them dimmed. No model; refuses loudly when the pose is missing or the building is not in the view.
// A made-up place: plan metres [east, north], camera at the origin unless said.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FRAME } from "../tools/lib/looks-capture.mjs";
import { markPhoto, MIN_SECTION_RATIO, poseOfSidecar, sectionShape, splitThinPhotos, targetBand } from "../tools/lib/looks-mark.mjs";

const SQUARE = [[-10, 20], [10, 20], [10, 40], [-10, 40]]; // a 20 m square, 20 m north of the camera; edge 0 is its south face, the one a camera to the south aims at
const S0 = [0];
const POSE = { heading: 0, pitch: 0, fov: 90 };
const [W, H] = [FRAME.clip[2], FRAME.clip[3]];
const CX = FRAME.viewport[0] / 2 - FRAME.clip[0], CY = FRAME.viewport[1] / 2 - FRAME.clip[1]; // the view's centre inside the photo
const F = FRAME.viewport[1] / 2 / Math.tan((POSE.fov * Math.PI) / 360); // fov is the vertical one, over the viewport's height
const near = (a, b, tol = 0.1) => assert.ok(Math.abs(a - b) < tol, `${a} is not within ${tol} of ${b}`);

test("the frame is the capture's own: a 1600 x 1000 view, the photo its 1200 x 860 clip", () => {
  assert.deepEqual(FRAME.viewport, [1600, 1000]);
  assert.deepEqual(FRAME.clip, [330, 70, 1200, 860]);
});

test("level camera facing the building: two vertical lines at the corners' bearings, the centre being the view's, not the photo's", () => {
  const b = targetBand({ pos: [0, 0], ring: SQUARE, faces: S0, pose: POSE });
  near(b.left.xAt(0), CX + (F * -10) / 20); // corner (-10, 20): tan = -0.5
  near(b.left.xAt(H), CX + (F * -10) / 20);
  near(b.right.xAt(500), CX + (F * 10) / 20);
  near(b.left_deg, -26.565, 0.01);
  near(b.right_deg, 26.565, 0.01);
  assert.deepEqual([b.left.visible, b.right.visible], [true, true]);
});

test("the heading turns the view: the same square seen from the west, facing east", () => {
  const ring = SQUARE.map(([e, n]) => [n, -e]); // the square turned a quarter turn clockwise: now 20 m east
  const b = targetBand({ pos: [0, 0], ring, faces: S0, pose: { ...POSE, heading: 90 } });
  const a = targetBand({ pos: [0, 0], ring: SQUARE, faces: S0, pose: POSE });
  near(b.left.xAt(300), a.left.xAt(300), 1e-6);
  near(b.right.xAt(300), a.right.xAt(300), 1e-6);
});

test("looking up 35 degrees: a vertical edge leans, through the point the horizontal-plane maths gives, towards the vanishing point", () => {
  const b = targetBand({ pos: [0, 0], ring: SQUARE, faces: S0, pose: { ...POSE, pitch: 35 } });
  const p = (35 * Math.PI) / 180;
  // corner (10, 20) at camera height: depth 20 cos p, image x = CX + F * 10 / depth, image y = CY + F * 20 sin p / depth
  const depth = 20 * Math.cos(p);
  const [x, y] = [CX + (F * 10) / depth, CY + (F * 20 * Math.sin(p)) / depth];
  near(b.right.xAt(y), x);
  assert.ok(b.right.xAt(0) < b.right.xAt(H), "the right edge leans left going up");
  assert.ok(b.left.xAt(0) > b.left.xAt(H), "the left edge leans right going up");
  const vp = [CX, CY - F / Math.tan(p)]; // vertical lines meet at the zenith's image
  near(b.left.xAt(vp[1]), vp[0], 0.01);
  near(b.right.xAt(vp[1]), vp[0], 0.01);
});

test("the extreme corners are chosen among the aimed faces' corners: an L-shaped outline, faces 0 and 2", () => {
  const ell = [[-10, 20], [4, 20], [4, 30], [30, 30], [30, 50], [-10, 50]]; // edge 0 (-10,20)-(4,20), edge 2 (4,30)-(30,30)
  const b = targetBand({ pos: [0, 0], ring: ell, faces: [0, 2], pose: POSE });
  near(b.left_deg, (Math.atan2(-10, 20) * 180) / Math.PI, 1e-6);
  near(b.right_deg, (Math.atan2(30, 30) * 180) / Math.PI, 1e-6);
});

test("the band is the aimed face, not the building's silhouette: the same square, aimed at its east face, from the south", () => {
  const b = targetBand({ pos: [0, 0], ring: SQUARE, faces: [1], pose: POSE }); // edge 1: (10,20)-(10,40), seen edge-on to the right of the south face
  near(b.left_deg, (Math.atan2(10, 40) * 180) / Math.PI, 1e-6);
  near(b.right_deg, (Math.atan2(10, 20) * 180) / Math.PI, 1e-6);
});

test("refuses a photo with no aimed face, a face that is no edge of the ring, never falling back to the outline", () => {
  for (const faces of [undefined, [], [4], [-1], [0.5], ["e0"]]) assert.throws(() => targetBand({ pos: [0, 0], ring: SQUARE, faces, pose: POSE }), /aimed face/);
});

test("refuses when the aimed face is not in the view though the building is: a face behind the camera's plane", () => {
  const behind = [[-10, -40], [10, -40], [10, -20], [-10, -20]];
  assert.throws(() => targetBand({ pos: [0, 0], ring: behind, faces: [0], pose: POSE }), /not in the view/);
});

test("refuses a camera inside the outline and a ring that is not one", () => {
  assert.throws(() => targetBand({ pos: [0, 30], ring: SQUARE, faces: S0, pose: POSE }), /inside the outline/);
  assert.throws(() => targetBand({ pos: [0, 0], ring: SQUARE.slice(0, 2), faces: S0, pose: POSE }), /ring/);
  assert.throws(() => targetBand({ pos: [0, 0], ring: [[0, 20], [10, Number.NaN], [10, 40]], faces: S0, pose: POSE }), /ring/);
});

test("a building the camera stands beside, half of it behind the near plane, still marks its front part", () => {
  const long = [[2, -30], [12, -30], [12, 30], [2, 30]]; // edge 3 is its west face, x = 2, from 30 m ahead back past the camera // runs from behind the camera to 30 m ahead, 2 m to its right
  const b = targetBand({ pos: [0, 0], ring: long, faces: [3], pose: POSE });
  assert.equal(b.left.visible, true);
  assert.equal(b.right.visible, false);
});

test("poseOfSidecar: the loaded panorama's heading, tilt (90 is level) and fov, never the requested ones", () => {
  const side = { pano: { lat: 1, lon: 2, heading: 171.4, tilt: 125, fov: 90 }, requested: { heading: 10, pitch: 0, fov: 60 } };
  assert.deepEqual(poseOfSidecar(side, "q1-s1"), { heading: 171.4, pitch: 35, fov: 90 });
  assert.throws(() => poseOfSidecar({ requested: {} }, "q1-s1"), /q1-s1.*pano/);
  assert.throws(() => poseOfSidecar({ pano: { lat: 1, lon: 2, heading: 1, fov: 90 } }, "q1-s1"), /q1-s1.*tilt/);
});

function pixel(file, x, y) {
  return execFileSync("magick", [file, "-format", `%[fx:round(255*p{${x},${y}}.r)],%[fx:round(255*p{${x},${y}}.g)],%[fx:round(255*p{${x},${y}}.b)]`, "info:"], { encoding: "utf8" }).split(",").map(Number);
}

test("markPhoto: outside the lines dimmed, between them untouched, the lines themselves drawn, size unchanged", () => {
  const dir = mkdtempSync(join(tmpdir(), "mark-"));
  const src = join(dir, "in.png"), dst = join(dir, "out.png");
  execFileSync("magick", ["-size", `${W}x${H}`, "xc:rgb(200,200,200)", src]);
  const b = targetBand({ pos: [0, 0], ring: SQUARE, faces: S0, pose: POSE }); // vertical lines at x = 220 and 720
  markPhoto({ src, dst, band: b });
  assert.equal(execFileSync("magick", ["identify", "-format", "%wx%h", dst], { encoding: "utf8" }), `${W}x${H}`);
  assert.deepEqual(pixel(dst, 470, 100), [200, 200, 200]); // between the lines
  const [r, g] = pixel(dst, 60, 100); assert.ok(r >= 15 && r <= 25 && g <= 25, `left of the line is faded 90% to black (200 -> 20): ${r}`);
  const [r2] = pixel(dst, 1100, 700); assert.ok(r2 >= 15 && r2 <= 25, `right of the line is faded 90% to black: ${r2}`);
  const [lr, lg, lb] = pixel(dst, 220, 400);
  assert.ok(lr > 200 && lg > 150 && lb < 100, `the line is drawn yellow: ${lr},${lg},${lb}`);
  writeFileSync(join(dir, "done"), "");
});

test("markPhoto refuses a photo of another size than the capture's clip", () => {
  const dir = mkdtempSync(join(tmpdir(), "mark-"));
  const src = join(dir, "in.png");
  execFileSync("magick", ["-size", "640x480", "xc:white", src]);
  assert.throws(() => markPhoto({ src, dst: join(dir, "out.png"), band: targetBand({ pos: [0, 0], ring: SQUARE, faces: S0, pose: POSE }) }), /640x480/);
});

// The marked section's shape on the photo (owner, 2026-12-11: "the aspect ratio of the highlighted section is also an
// indicator"): its mean width on the photo (area / photo height) against the photo's height. A photo whose section is thinner
// than MIN_SECTION_RATIO is dropped before the writer sees it.
test("sectionShape: the marked section's mean width on the photo against the photo's height", () => {
  const s = sectionShape(targetBand({ pos: [0, 0], ring: SQUARE, faces: S0, pose: POSE })); // lines at x = 220 and 720
  near(s.width_px, 500, 0.5);
  assert.equal(s.height_px, H);
  near(s.ratio, 500 / H, 1e-3);
});

test("sectionShape counts only the part of the section on the photo", () => {
  const wide = [[-30, 20], [10, 20], [10, 40], [-30, 40]]; // left line at x = 470 - 750 = -280, off the photo; right at 720
  near(sectionShape(targetBand({ pos: [0, 0], ring: wide, faces: S0, pose: POSE })).width_px, 720, 0.5);
});

test("sectionShape of a slanted band (camera tilted up) is its area over the photo's height", () => {
  const b = targetBand({ pos: [0, 0], ring: SQUARE, faces: S0, pose: { ...POSE, pitch: 35 } });
  let sum = 0; for (let y = 0.5; y < H; y += 1) sum += Math.max(0, Math.min(W, b.right.xAt(y)) - Math.max(0, b.left.xAt(y)));
  near(sectionShape(b).width_px, sum / H, 0.5);
});

test("splitThinPhotos drops each photo whose section is thinner than MIN_SECTION_RATIO, by name, and keeps the rest", () => {
  const thin = { file: "a-o.jpg", shape: { width_px: 10, height_px: H, ratio: MIN_SECTION_RATIO - 0.001 } };
  const ok = { file: "a-s1.jpg", shape: { width_px: 400, height_px: H, ratio: MIN_SECTION_RATIO } };
  const r = splitThinPhotos([thin, ok]);
  assert.deepEqual(r.kept.map((p) => p.file), ["a-s1.jpg"]);
  assert.deepEqual(r.dropped.map((p) => p.file), ["a-o.jpg"]);
  assert.match(r.dropped[0].why, /thinner than/);
  assert.equal(r.no_photo, null);
});

test("splitThinPhotos with every photo too thin keeps none and says the building gets no look from photos", () => {
  const r = splitThinPhotos([{ file: "a-o.jpg", shape: { width_px: 10, height_px: H, ratio: 0.01 } }]);
  assert.deepEqual(r.kept, []);
  assert.match(r.no_photo, /no look from photos.*a-o\.jpg/);
});

test("splitThinPhotos refuses a photo without a shape, never keeping it by default", () => {
  assert.throws(() => splitThinPhotos([{ file: "a-o.jpg" }]), /a-o\.jpg.*shape/);
});
