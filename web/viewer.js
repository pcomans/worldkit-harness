import { disposeTile, surfacesLayer, shadowsLayer, tileShadow } from "./tile-resources.js";
import { frameBudget, pixelRatio } from "./frame-budget.js";
import { applySwatch, lighting } from "./surfaces.js";
import { simulation } from "./simulation.js";
import * as T from "three/webgpu";
import { tileSizeM } from "../pipeline/lib/quad-grid.mjs";
import { draw as drawDistance, frameAt, makeTree, placement, predict, select, visible } from "./streaming.js";

const manifest = await (await fetch("/tileset.json")).json();
const properties = manifest.metadata.properties;
if (
  manifest.root.children.length !== 2 ||
  manifest.root.children.some(
    (t) =>
      t.geometricError !== 26214.4 ||
      t.implicitTiling.subtreeLevels !== 7 ||
      t.implicitTiling.availableLevels !== 19 ||
      t.implicitTiling.subdivisionScheme !== "QUADTREE",
  ) ||
  !Number.isFinite(properties.draw_hysteresis_m) ||
  properties.draw_hysteresis_m < 0
)
  throw Error("Expected WorldKit's two implicit roots and draw hysteresis");
const lat = properties.starts_lat[0],
  lon = properties.starts_lon[0];
let frame = frameAt(lat, lon);
const renderer = new T.WebGPURenderer({ antialias: true, reversedDepthBuffer: true });
await renderer.init();
document.body.append(renderer.domElement);
const scene = new T.Scene();
const updateLighting = lighting(scene, renderer);
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
const sun = new T.DirectionalLight(0xffefd5, 2.15);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFShadowMap;
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -360, right: 360, top: 360, bottom: -360, far: 1800 });
sun.shadow.camera.updateProjectionMatrix();
sun.shadow.normalBias = 0.24;
sun.shadow.bias = -0.00012;
scene.add(sun.target);
scene.add(sun, new T.HemisphereLight(0xf4faff, 0xf0d7c2, 0.85));
const camera = new T.PerspectiveCamera(65, 1, 0.2, drawDistance + 2500);
camera.layers.enable(surfacesLayer);
sun.shadow.camera.layers.enable(shadowsLayer);
camera.rotation.order = "YXZ";
let invalidate = true;
function resize() {
  invalidate = true;
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(pixelRatio(innerWidth, innerHeight, devicePixelRatio));
  renderer.setSize(innerWidth, innerHeight);
}
resize();
window.onresize = resize;
const canvas = renderer.domElement;
const error = document.querySelector("#error");
const sim = simulation(scene, camera, frame, properties, stopLoading);
const viewButtons = document.querySelectorAll("[data-view]");
for (const button of viewButtons) {
  button.onclick = () => {
    button.blur();
    sim.openView(button.dataset.view, frame);
  };
}
const held = new Map();
window.onkeydown = (e) => {
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
  const name = e.code.replace(/^Key|^Arrow/, "").replace(/^Shift(Left|Right)$/, "Shift");
  if (!/^(W|A|S|D|C|F|Q|E|Up|Down|Left|Right|Shift|Space)$/.test(name)) return;
  e.preventDefault();
  held.set(e.code, name);
  sim.key(name, true);
};
window.onkeyup = (e) => {
  const name = held.get(e.code);
  if (!name) return;
  held.delete(e.code);
  if (![...held.values()].includes(name)) sim.key(name, false);
};
window.onblur = () => {
  for (const name of held.values()) sim.key(name, false);
  held.clear();
};
canvas.onclick = () => canvas.requestPointerLock?.()?.catch(() => {}); // Drag still works when capture is unavailable.
canvas.onpointermove = (e) => {
  if (document.pointerLockElement === canvas || e.buttons === 1) sim.look(e.movementX, e.movementY);
};
const coordinates = document.querySelector("#position");
const loaded = new Map(),
  pending = new Set(),
  failures = new Map();
let wanted = new Map(),
  failed = false,
  nodes;
let queue = [],
  dirty = true,
  lastFocus,
  lastTime = 0;
const unknownMaterial = new T.MeshLambertMaterial({ color: 0xff00ff, side: T.DoubleSide });
const materials = new Map();
function acquireMaterial(name, base, vertexColors, roughness, metallic, textured) {
  if (name === "terrain") return unknownMaterial;
  const key = JSON.stringify([name, base, vertexColors, roughness, metallic, textured]);
  let material = materials.get(key);
  if (!material) {
    material = new T.MeshStandardMaterial({
      color: new T.Color().fromArray(base),
      vertexColors,
      roughness,
      metalness: metallic,
      side: T.DoubleSide,
    });
    if (textured) applySwatch(material, name === "building" ? "massing.default" : name.slice(7));
    if (name === "glass_clear") {
      material.transparent = true;
      material.opacity = 0.16;
      material.depthWrite = false;
    }
    if (name === "glass") material.color.multiplyScalar(0.55);
    material.userData = { key, users: 0 };
    materials.set(key, material);
  }
  material.userData.users++;
  return material;
}
function releaseMaterial(material) {
  if (material !== unknownMaterial && --material.userData.users === 0) {
    materials.delete(material.userData.key);
    material.dispose();
  }
}
let unknownMesh;
function drawUnknown(runs) {
  if (!unknownMesh || runs.length > unknownMesh.instanceMatrix.count) {
    if (unknownMesh) {
      scene.remove(unknownMesh);
      unknownMesh.geometry.dispose();
      unknownMesh.dispose();
    }
    const plane = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    unknownMesh = new T.InstancedMesh(plane, unknownMaterial, Math.max(1, runs.length * 2));
    scene.add(unknownMesh);
  }
  const matrix = new T.Matrix4();
  unknownMesh.count = runs.length;
  runs.forEach(({ x, z, width, depth }, i) => {
    matrix.makeScale(width, 1, depth).setPosition(x + width / 2, 0, z + depth / 2);
    unknownMesh.setMatrixAt(i, matrix);
  });
  unknownMesh.instanceMatrix.needsUpdate = true;
  unknownMesh.computeBoundingSphere();
}
const ground = document.querySelector("#ground");
let highlight = true;
ground.onclick = () => {
  invalidate = true;
  ground.blur();
  highlight = !highlight;
  unknownMaterial.color.set(highlight ? 0xff00ff : 0x969591);
  ground.setAttribute("aria-pressed", String(highlight));
  ground.textContent = "Unknown ground · " + (highlight ? "pink" : "gray");
};
function place(group, tile) {
  const r = placement(frame, tile);
  const { W, H } = tileSizeM(tile.L, tile.y);
  group.position.set(r.x, 0, r.z);
  group.scale.set(r.width / W, 1, r.depth / H);
}
function draw({ tile, parts, shadow, lights, collisionSource }) {
  const group = new T.Group();
  group.userData.collisionSource = collisionSource;
  const { W, H } = tileSizeM(tile.L, tile.y);
  group.userData.lights = lights.map((s) => ({ ...s, local: [s.at[0] * W, s.at[1], s.at[2] * H] }));
  group.visible = false;
  place(group, tile);
  for (const { position, normal, index, color, base, name, uv, roughness, metallic } of parts) {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute("position", new T.BufferAttribute(position, 3));
    geometry.setIndex(new T.BufferAttribute(index, 1));
    if (color) geometry.setAttribute("color", new T.BufferAttribute(color, 4, true));
    geometry.setAttribute("normal", new T.BufferAttribute(normal, 3));
    if (uv) geometry.setAttribute("uv", new T.BufferAttribute(uv, 2));
    const material = acquireMaterial(name, base, !!color, roughness, metallic, !!uv);
    const mesh = new T.Mesh(geometry, material);
    mesh.name = name;
    mesh.receiveShadow = true;
    if (shadow) mesh.layers.set(surfacesLayer);
    else mesh.castShadow = true;
    group.add(mesh);
  }
  if (shadow) group.add(tileShadow(shadow));
  scene.add(group);
  return group;
}

const workers = Array.from({ length: 2 }, () => {
  const worker = new Worker("./worker.js", { type: "module" });
  worker.onerror = (e) => stopLoading(e.message || "Worker failed");
  worker.onmessage = ({ data }) => {
    worker.busy = false;
    if (failed) return;
    if (data.error) {
      const t = data.tile;
      pending.delete(t.id);
      if (t.index) return stopLoading("World index · " + data.error);
      if (!wanted.has(t.id)) return pump();
      if (t.L === 18) return stopLoading(t.id + " · " + data.error);
      const r = placement(frame, t);
      const marker = new T.Mesh(
        new T.BoxGeometry(1, 1, 1),
        new T.MeshBasicMaterial({ color: 0xff0000, wireframe: true }),
      );
      marker.scale.set(r.width, 100, r.depth);
      marker.position.set(r.x + r.width / 2, 0, r.z + r.depth / 2);
      failures.set(t.id, marker);
      scene.add(marker);
      error.textContent = t.id + " · " + data.error;
      console.error(error.textContent);
      return pump();
    }
    if (data.addresses) {
      try {
        nodes = makeTree(data.addresses);
      } catch (e) {
        stopLoading(e.message);
      }
      return;
    }
    const { tile } = data;
    pending.delete(tile.id);
    if (wanted.has(tile.id)) {
      loaded.set(tile.id, draw(data));
      dirty = true;
    }
    pump();
  };
  return worker;
});
workers[0].postMessage({ index: true, properties });

function stopLoading(message) {
  failed = true;
  for (const button of viewButtons) button.disabled = true;
  error.textContent = message;
}
function pump() {
  if (failed) return;
  for (const worker of workers) {
    if (worker.busy || !queue.length) continue;
    const { id, L, x, y, openWater } = queue.shift().tile;
    worker.busy = true;
    pending.add(id);
    worker.postMessage({ id, L, x, y, openWater });
  }
}

function update(now, p) {
  if (!nodes || failed) return;
  const rebasing = frame.needsRebase(p);
  if (rebasing) {
    const ll = frame.coords(p);
    frame = frameAt(ll.lat, ll.lon);
    Object.assign(p, frame.position(ll.lat, ll.lon));
    for (const [id, group] of loaded) place(group, nodes.get(id));
    dirty = true;
  }
  if (rebasing || !lastFocus || now - lastTime >= 100) {
    const ahead = lastFocus ? predict(frame, p, lastFocus, (now - lastTime) / 1000) : p;
    lastFocus = frame.coords(p);
    lastTime = now;
    const runs = [];
    const next = select(nodes, frame, p, ahead, wanted, properties.draw_hysteresis_m, runs);
    drawUnknown(runs);
    if (!wanted.size || next.size !== wanted.size || [...next.keys()].some((id) => !wanted.has(id))) dirty = true;
    wanted = next;
    for (const [id, marker] of failures) {
      if (wanted.has(id)) {
        const r = placement(frame, nodes.get(id));
        marker.scale.set(r.width, 100, r.depth);
        marker.position.set(r.x + r.width / 2, 0, r.z + r.depth / 2);
        continue;
      }
      scene.remove(marker);
      marker.geometry.dispose();
      marker.material.dispose();
      failures.delete(id);
      if (!failures.size) error.textContent = "";
    }
    for (const [id, group] of loaded) {
      if (wanted.has(id)) continue;
      disposeTile(scene, group, releaseMaterial);
      loaded.delete(id);
    }
    queue = [...wanted.values()]
      .filter(({ tile }) => !loaded.has(tile.id) && !pending.has(tile.id) && !failures.has(tile.id))
      .sort((a, b) => a.priority - b.priority);
    pump();
  }
  if (dirty) {
    const shown = visible(wanted, loaded);
    for (const [id, group] of loaded) group.visible = shown.has(id);
    sun.target.position.set(p.x, properties.starts_height_m[0], p.z);
    sun.position.copy(sun.target.position).add(new T.Vector3(-400, 700, 300));
    invalidate = true;
    dirty = false;
  }
}

const budget = frameBudget(renderer.backend.device?.queue, stopLoading);
const lastEye = new T.Vector3();
const lastLook = new T.Quaternion();
let last = 0;
document.addEventListener("visibilitychange", () => {
  invalidate = true;
});
await renderer.setAnimationLoop((now) => {
  if (failed || document.hidden) return;
  const focus = sim.focus(frame);
  update(now, focus ?? frame.position(lat, lon));
  sim.sync(frame, loaded, wanted);
  if (!focus) return;
  // Keep occasional idle frames for settling suspension and async textures.
  const active =
    invalidate ||
    held.size > 0 ||
    lastEye.distanceToSquared(camera.position) > 1e-6 ||
    lastLook.angleTo(camera.quaternion) > 0.0001;
  if (!budget.due(now, active)) return;
  updateLighting(loaded.values(), camera);
  renderer.render(scene, camera);
  budget.submitted(now);
  invalidate = false;
  lastEye.copy(camera.position);
  lastLook.copy(camera.quaternion).normalize();
  if (viewButtons[0].disabled) for (const button of viewButtons) button.disabled = false;
  if (now - last > 400) {
    const { lat: a, lon: b } = frame.coords(focus);
    coordinates.textContent = a.toFixed(5) + ", " + b.toFixed(5) + "  /  " + focus.y.toFixed(0) + " m";
    last = now;
  }
});
