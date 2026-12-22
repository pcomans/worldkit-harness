// The matched-view camera maths (tools/lib/view-camera.mjs) and the PNG
// reader the shot check uses. A made-up frame: no real place.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { deflateSync } from "node:zlib";

import { metresPerDegree } from "../pipeline/lib/projection.mjs";
import { readPng } from "../tools/lib/png-read.mjs";
import {
  cameraAxes, cameraFromSidecar, checkMarks, findMark, focalPx, globeCamera, hfovFromVfov, offsetLatLon, parseGlobeUrl,
  projectTop, projectView, toLatLon, toWorld, vfovFromHfov, viewArg,
} from "../tools/lib/view-camera.mjs";

// The game's frame as a shot's sidecar records it (view_shot.gd: place.frame, [lat, lon]).
const CS = [10, 20];
const SIZE = [1280, 800];
const near = (a, b, tol = 1e-6, what = "") => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} is not ${b} (±${tol})`);

test("latitude and longitude to the world's frame and back: north is -z, east +x", () => {
  const [east, north] = metresPerDegree(10);
  const p = toWorld(CS, 10.001, 20);
  near(p.x, 0, 1e-9);
  near(p.z, -north * 0.001, 1e-9, "z of 0.001 degrees north");
  const q = toWorld(CS, 10, 20.001);
  near(q.x, east * 0.001, 1e-9, "x of 0.001 degrees east");
  const back = toLatLon(CS, 123.4, -567.8);
  const again = toWorld(CS, back.lat, back.lon);
  near(again.x, 123.4, 1e-6);
  near(again.z, -567.8, 1e-6);
});

const cam = (heading, pitch, hfov = 90) => ({ world: [0, 10, 0], heading, pitch, hfov, size: SIZE });

test("heading 0 looks north, 90 east, 180 south; right is clockwise of the heading", () => {
  const north = [0, 10, -100];
  const east = [100, 10, 0];
  let p = projectView(cam(0, 0), north);
  near(p.u, 640, 1e-9, "north at heading 0, u");
  near(p.v, 400, 1e-9, "north at heading 0, v");
  near(projectView(cam(0, 0), [10, 10, -100]).u, 640 + focalPx(1280, 90) * 0.1, 1e-9, "a point east of north lands right");
  p = projectView(cam(90, 0), east);
  near(p.u, 640, 1e-9, "east at heading 90");
  assert.ok(projectView(cam(90, 0), [100, 10, -20]).u < 640, "north of east lands left at heading 90");
  assert.equal(projectView(cam(180, 0), north), null, "north is behind at heading 180");
  near(projectView(cam(270, 0), [-100, 10, 0]).u, 640, 1e-9, "west at heading 270");
  const axes = cameraAxes(0, 0);
  assert.deepEqual(axes.up.map((v) => Math.round(v * 1e9) / 1e9 + 0), [0, 1, 0]);
});

test("pitch: negative looks down; -90 straight down with north at the top", () => {
  near(projectView(cam(0, -45), [0, 0, -10]).v, 400, 1e-9, "45 degrees down the line of sight");
  assert.ok(projectView(cam(0, 0), [0, 0, -100]).v > 400, "a point below the camera lands below the centre");
  const down = cam(0, -90);
  near(projectView(down, [0, 0, 0]).u, 640, 1e-9);
  near(projectView(down, [0, 0, 0]).v, 400, 1e-9);
  assert.ok(projectView(down, [0, 0, -5]).v < 400, "north at the top");
  assert.ok(projectView(down, [5, 0, 0]).u > 640, "east at the right");
});

test("the horizontal field of view spans the image's width; vertical and horizontal agree", () => {
  // 45 degrees right of the heading at hfov 90: the right edge.
  near(projectView(cam(0, 0, 90), [100, 10, -100]).u, 1280, 1e-9);
  near(projectView(cam(0, 0, 60), [-Math.tan(Math.PI / 6) * 100, 10, -100]).u, 0, 1e-9);
  const v = vfovFromHfov(90, 1280, 800);
  near(hfovFromVfov(v, 1280, 800), 90, 1e-9);
  near(v, 2 * Math.atan(800 / 1280) * 180 / Math.PI, 1e-9);
  // The vertical edge: a point vfov/2 above level at the top row.
  const up = Math.tan(v / 2 * Math.PI / 180) * 100;
  near(projectView(cam(0, 0, 90), [0, 10 + up, -100]).v, 0, 1e-9);
});

test("top view: north up, east right, the width across the image", () => {
  const top = { centre: [50, -20], width_m: 400, size: SIZE };
  assert.deepEqual(projectTop(top, [50, 0, -20]), { u: 640, v: 400 });
  near(projectTop(top, [60, 0, -20]).u, 640 + 10 / (400 / 1280), 1e-9);
  near(projectTop(top, [50, 0, -30]).v, 400 - 10 / (400 / 1280), 1e-9, "north is up");
  near(projectTop(top, [250, 0, -20]).u, 1280, 1e-9, "the half width at the edge");
});

test("a globe view address gives the camera: range × sin(tilt) back against the heading, range × cos(tilt) up", () => {
  const view = parseGlobeUrl("https://example.org/web/@10.0,20.0,50a,100d,35y,90h,60t,0r");
  assert.deepEqual(view, { target: { lat: 10, lon: 20, alt: 50 }, range: 100, vfov: 35, heading: 90, tilt: 60, roll: 0 });
  const c = globeCamera(view);
  near(c.alt, 100, 1e-9, "camera height");
  near(c.pitch, -30, 1e-9);
  near(c.lat, 10, 1e-9, "heading 90: the camera is due west of the point");
  const west = toWorld(CS, c.lat, c.lon);
  near(west.x, -86.6025, 0.001, "86.6 m west (the frame and the move both on the ellipsoid)");
  assert.throws(() => parseGlobeUrl("https://example.org/no-camera"));
  assert.equal(viewArg({ ...c, vfov: 35 }), `--view=lat=${Number(c.lat.toFixed(8))},lon=${Number(c.lon.toFixed(8))},alt=100,heading=90,pitch=-30,vfov=35`);
  // The camera looks back at the point it was moved from.
  const target = toWorld(CS, 10, 20);
  const p = projectView({ world: [west.x, c.alt, west.z], heading: c.heading, pitch: c.pitch, hfov: hfovFromVfov(35, 1280, 800), size: SIZE }, [target.x, 50, target.z]);
  near(p.u, 640, 1e-6);
  near(p.v, 400, 1e-6);
});

test("offsetLatLon moves by metres on the ellipsoid", () => {
  const p = offsetLatLon(45, 7, 1000, 0);
  near((p.lat - 45) * metresPerDegree(45)[1], 1000, 1e-6, "1 km north at 45 degrees");
  const q = offsetLatLon(0, 0, 0, 1000);
  near(q.lon * metresPerDegree(0)[0], 1000, 1e-6, "1 km east at the equator");
});

test("a sidecar without the game's frame (place.frame, [lat, lon]) is refused by name", () => {
  const camera = { lat: 10, lon: 20, width_m: 100 };
  for (const place of [{}, { coordinate_system: { origin_lat: 10, origin_lon: 20 } }, { frame: [10] }, { frame: ["10", 20] }]) {
    const sidecar = { kind: "top", size: [64, 40], place, camera, marks: [] };
    assert.throws(() => cameraFromSidecar(sidecar), /place\.frame/u, JSON.stringify(place));
    assert.throws(() => checkMarks(sidecar, { width: 64, height: 40, channels: 3, data: new Uint8Array(64 * 40 * 3) }), /place\.frame/u);
  }
});

// A tiny PNG writer for the reader's test: every row filter.
function writePng(width, height, channels, pixels, filters) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, body) => {
    const out = Buffer.alloc(12 + body.length);
    out.writeUInt32BE(body.length, 0);
    out.write(type, 4, "latin1");
    body.copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + body.length)), 8 + body.length);
    return out;
  };
  const stride = width * channels;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const f = filters[y % filters.length];
    raw[y * (stride + 1)] = f;
    for (let x = 0; x < stride; x++) {
      const v = pixels[y * stride + x];
      const a = x >= channels ? pixels[y * stride + x - channels] : 0;
      const b = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const c = x >= channels && y > 0 ? pixels[(y - 1) * stride + x - channels] : 0;
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      const pred = [0, a, b, (a + b) >> 1, paeth][f];
      raw[y * (stride + 1) + 1 + x] = (v - pred) & 255;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = channels === 4 ? 6 : 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

test("the PNG reader undoes every row filter", () => {
  const width = 7;
  const height = 10;
  for (const channels of [3, 4]) {
    const pixels = Uint8Array.from({ length: width * height * channels }, (_, k) => (k * 37 + (k >> 3) * 11) & 255);
    const image = readPng(writePng(width, height, channels, pixels, [0, 1, 2, 3, 4]));
    assert.equal(image.width, width);
    assert.equal(image.height, height);
    assert.equal(image.channels, channels);
    assert.deepEqual(Array.from(image.data), Array.from(pixels));
  }
});

// A grey picture with magenta balls (mark_px 2: radius 2 px) where the
// maths of a top view puts given world points; the sidecar to go with it.
function markedTop(points, width = 200, height = 120, drawn = points) {
  const top = { lat: 10, lon: 20, width_m: width, size: [width, height] }; // 1 m a pixel
  const data = new Uint8Array(width * height * 3).fill(90);
  const centre = toWorld(CS, 10, 20);
  for (const [x, z] of drawn) {
    const p = projectTop({ centre: [centre.x, centre.z], width_m: width, size: [width, height] }, [centre.x + x, 0, centre.z + z]);
    for (let y = 0; y < height; y++) for (let u = 0; u < width; u++) {
      if ((u + 0.5 - p.u) ** 2 + (y + 0.5 - p.v) ** 2 <= 4) data.set([255, 0, 255], (y * width + u) * 3);
    }
  }
  const marks = points.map(([x, z], k) => {
    const ll = toLatLon(CS, centre.x + x, centre.z + z);
    return { name: `m${k}`, lat: ll.lat, lon: ll.lon, alt: 0, godot_pixel: [width / 2 + x, height / 2 + z] };
  });
  return {
    image: { width, height, channels: 3, data },
    sidecar: { kind: "top", size: top.size, mark_px: 2, place: { frame: CS }, camera: { lat: 10, lon: 20, width_m: width }, marks },
  };
}

test("marks: found by colour in a circle round the maths' pixel, compared with Godot's pixel", () => {
  const { image, sidecar } = markedTop([[-30, 10], [40, -20]]);
  const rows = checkMarks(sidecar, image, 1);
  assert.deepEqual(rows.map((r) => r.status), ["ok", "ok"]);
  near(rows[0].found.u, 70, 1e-6);
  near(rows[0].found.v, 70, 1e-6);
  assert.equal(findMark(image, 100, 60, 3), null, "nothing where no ball is");
  sidecar.marks[1].godot_pixel = [145, 40];
  const off = checkMarks(sidecar, image, 1)[1];
  assert.equal(off.status, "off", "Godot's pixel 5 px off fails");
  assert.equal(off.ok, false);
});

test("marks close together are reported as too close, never merged into a false failure", () => {
  // Two balls 4 px apart (they merge in the picture) and one well apart.
  const { image, sidecar } = markedTop([[0, 0], [4, 0], [50, 30]]);
  const rows = checkMarks(sidecar, image, 1);
  assert.deepEqual(rows.map((r) => r.status), ["too close", "too close", "ok"]);
  assert.deepEqual(rows.map((r) => r.ok), [null, null, true]);
  // A too-close mark is still held to Godot's pixel: 3 px off the maths fails.
  sidecar.marks[1].godot_pixel[0] += 3;
  const off = checkMarks(sidecar, image, 1);
  assert.deepEqual(off.map((r) => r.status), ["too close", "off", "ok"]);
  assert.equal(off[1].ok, false);
  near(off[1].godot_off, 3, 1e-6);
  // Just far enough apart (more than twice the window, 2 × 2.5 × 2 px): both checked and right.
  const apart = markedTop([[0, 0], [11, 0]]);
  assert.deepEqual(checkMarks(apart.sidecar, apart.image, 1).map((r) => r.status), ["ok", "ok"]);
});

test("marks out of the picture, behind the camera or not placed are not checked; a missing one fails", () => {
  // One beyond the right edge, one on it, one inside but not drawn.
  const { image, sidecar } = markedTop([[150, 0], [99, 0], [-20, -20]], 200, 120, [[150, 0], [99, 0]]);
  sidecar.marks.push({ name: "skipped", lat: 10, lon: 20, skipped: "no ground there" });
  const rows = checkMarks(sidecar, image, 1);
  assert.deepEqual(rows.map((r) => r.status), ["not in view", "not in view", "missing", "not placed"]);
  assert.deepEqual(rows.map((r) => r.ok), [null, null, false, null]);
  const behind = {
    kind: "view", size: [64, 40], mark_px: 5, place: { frame: CS },
    camera: { lat: 10, lon: 20, alt_m: 0, heading_deg: 0, pitch_deg: 0, hfov_deg: 90 },
    marks: [{ name: "south", ...toLatLon(CS, 0, 100), alt: 0 }],
  };
  const row = checkMarks(behind, { width: 64, height: 40, channels: 3, data: new Uint8Array(64 * 40 * 3) })[0];
  assert.equal(row.status, "not in view");
  assert.equal(row.why, "behind the camera");
});

test("the globe command refuses a rolled view unless told, and states the height datum it assumes", () => {
  const tool = fileURLToPath(new URL("../tools/view-camera.mjs", import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [tool, "globe", ...args], { encoding: "utf8" });
  const rolled = run("https://example.org/web/@10.0,20.0,50a,100d,35y,90h,60t,5r");
  assert.equal(rolled.status, 1);
  assert.match(rolled.stderr, /rolled 5 degrees/u);
  assert.equal(rolled.stdout, "");
  const forced = run("https://example.org/web/@10.0,20.0,50a,100d,35y,90h,60t,5r", "--ignore-roll");
  assert.equal(forced.status, 0);
  assert.match(forced.stderr, /rolled 5 degrees/u);
  assert.match(forced.stdout, /roll 5 IGNORED/u);
  const level = run("https://example.org/web/@10.0,20.0,50a,100d,35y,90h,60t,0r");
  assert.equal(level.status, 0);
  assert.equal(level.stderr, "");
  assert.match(level.stdout, /^--view=lat=10,/u);
  assert.match(level.stdout, /datums are assumed to agree/u);
});
