import * as T from "three/webgpu";
import { placement } from "./streaming.js";
import { tileSizeM } from "../pipeline/lib/quad-grid.mjs";

// The native MeshInstance3D surfaces are the only source of actor geometry.
function surface(encoded) {
  const { position, normal, index, rgb, roughness, metalness } = JSON.parse(encoded);
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  geometry.setAttribute("normal", new T.Float32BufferAttribute(normal, 3));
  // Convert Godot clockwise faces to Three.js counterclockwise faces.
  if (!index.length) for (let i = 0; i < position.length / 3; i++) index.push(i);
  for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
  geometry.setIndex(index);
  const color = new T.Color().setRGB(...rgb, T.SRGBColorSpace);
  const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial({ color, roughness, metalness }));
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

// A local Godot web instance owns simulation only. Its coordinates stay in the
// spawn frame while the graphics origin can move independently.
export function simulation(scene, camera, simFrame, properties, fail) {
  const model = new T.Group();
  scene.add(model);
  const player = simFrame.position(properties.starts_lat[0], properties.starts_lon[0]);
  const jobs = [],
    tiles = new Map(),
    events = [];
  let pose,
    spawned = false,
    openView;
  const yaw = -T.MathUtils.degToRad(properties.starts_heading_deg[0]);
  const height = properties.starts_height_m[0];
  const bridge = {
    key: () => events.shift() ?? null,
    look_x: 0,
    look_y: 0,
    // Godot checks the typed array against its own iframe's JS constructors.
    next() {
      const job = jobs.shift();
      if (job?.buffer) job.buffer = new engine.contentWindow.Uint8Array(job.buffer);
      return job ?? null;
    },
    ready(callback) {
      openView = callback;
    },
    openLink(url) {
      window.open(url, "_blank", "noopener,noreferrer");
    },
    surface(i, encoded) {
      const mesh = surface(encoded);
      if (i !== model.children.length) throw Error("Unexpected Godot mesh order");
      model.add(mesh);
    },
    part(i, x, y, z, qx, qy, qz, qw, visible) {
      const mesh = model.children[i];
      mesh.visible = visible;
      mesh.userData.pose = { x, y, z, qx, qy, qz, qw };
    },
    fail,
    pose(x, y, z, qx, qy, qz, qw, fov, near, fx, fy, fz) {
      pose = { x, y, z, qx, qy, qz, qw, fov, near, focus: { x: fx, y: fy, z: fz } };
    },
  };
  window.worldkitSimulation = bridge;
  const engine = document.createElement("iframe");
  engine.tabIndex = -1;
  engine.title = "Godot Jolt simulation";
  engine.src = "/physics/index.html";
  document.body.append(engine);
  engine.onload = () => {
    if (!engine.contentDocument.querySelector("canvas")) fail("Build the Godot web export first");
  };
  const worker = new Worker("./worker.js", { type: "module" });
  worker.onerror = (e) => fail(e.message);
  worker.onmessage = ({ data }) => {
    if (data.error) return fail(data.error);
    const info = tiles.get(data.id);
    if (!info) return;
    const points = new Float32Array(data.buffer);
    for (let i = 0; i < points.length; i += 3) {
      points[i] *= info.sx;
      points[i + 2] *= info.sz;
    }
    jobs.push({ type: "put", ...data, x: info.r.x, z: info.r.z });
    info.decoded = true;
  };
  function sync(frame, loaded, wanted) {
    if (pose) {
      const ll = simFrame.coords(pose);
      const { x, z } = frame.position(ll.lat, ll.lon);
      const { y, qx, qy, qz, qw } = pose;
      for (const mesh of model.children) {
        const v = mesh.userData.pose;
        const at = simFrame.coords(v);
        const point = frame.position(at.lat, at.lon);
        mesh.position.set(point.x, v.y, point.z);
        mesh.quaternion.set(v.qx, v.qy, v.qz, v.qw);
      }
      camera.position.set(x, y, z);
      camera.quaternion.set(qx, qy, qz, qw).normalize();
      if (camera.fov !== pose.fov || camera.near !== pose.near) {
        camera.fov = pose.fov;
        camera.near = pose.near;
        camera.updateProjectionMatrix();
      }
    }
    for (const id of tiles.keys())
      if (!loaded.has(id)) {
        jobs.push({ type: "drop", id });
        tiles.delete(id);
      }
    let nearby = 0,
      missing = false;
    for (const { tile } of wanted.values()) {
      if (tile.level !== 0) continue;
      const r = placement(simFrame, tile);
      const focus = pose?.focus ?? player;
      if (
        Math.hypot(
          Math.max(r.x - focus.x, 0, focus.x - r.x - r.width),
          Math.max(r.z - focus.z, 0, focus.z - r.z - r.depth),
        ) > 110
      )
        continue;
      // The simulation only installs world-layer colliders. Open water
      // has exactly one water-layer collider and no file to wait for.
      if (tile.openWater) continue;
      nearby++;
      const source = loaded.get(tile.id)?.userData.collisionSource;
      if (!source) {
        missing = true;
        continue;
      }
      if (!tiles.has(tile.id)) {
        const { W, H } = tileSizeM(tile.L, tile.y);
        tiles.set(tile.id, { r, sx: r.width / W, sz: r.depth / H });
        const { id, L, x, y } = tile;
        worker.postMessage({ id, L, x, y, collision: source });
      }
      if (!tiles.get(tile.id).decoded) missing = true;
    }
    if (openView && !spawned && !missing && nearby && !jobs.length) {
      jobs.push({ type: "spawn", x: player.x, z: player.z, y: height, yaw });
      spawned = true;
    }
  }
  return {
    openView(site, frame) {
      const { lat, lon } = frame.coords(camera.position);
      const forward = camera.getWorldDirection(new T.Vector3());
      openView(site, lat, lon, camera.position.y, forward.x, forward.y, forward.z, camera.fov, camera.aspect);
    },
    look(dx, dy) {
      bridge.look_x += dx;
      bridge.look_y += dy;
    },
    key(name, pressed) {
      if (pose) events.push({ name, pressed });
    },
    sync,
    focus(frame) {
      if (!pose) return null;
      const ll = simFrame.coords(pose.focus);
      return { ...frame.position(ll.lat, ll.lon), y: pose.focus.y };
    },
  };
}
