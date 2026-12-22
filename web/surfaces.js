import * as T from "three/webgpu";
import { DynamicLighting } from "three/addons/lighting/DynamicLighting.js";

// Match tile_surface.gdshaderinc: face-aligned walls, plan coordinates on roofs.
export function surfaceUV(position, normal) {
  const uv = new Float32Array((position.length / 3) * 2);
  for (let i = 0, j = 0; i < position.length; i += 3, j += 2) {
    if (Math.abs(normal[i + 1]) < Math.SQRT1_2) {
      const x = normal[i],
        z = normal[i + 2];
      uv[j] = (position[i] * z - position[i + 2] * x) / (Math.hypot(x, z) || 1);
      uv[j + 1] = -position[i + 1];
    } else {
      uv[j] = position[i];
      uv[j + 1] = position[i + 2];
    }
  }
  return uv;
}

const textures = new T.TextureLoader();
export function applySwatch(material, id) {
  const path = "/swatches/" + id + "/";
  const maps = [];
  material.addEventListener("dispose", () => {
    for (const map of maps) map.dispose();
  });
  async function install() {
    const response = await fetch(path + "texture.json");
    if (!response.ok) throw Error("Missing swatch " + id);
    const meta = await response.json();
    if (meta.swatch !== id || !(meta.tile_m > 0)) throw Error("Invalid swatch " + id);
    const loaded = await Promise.all(
      ["basecolor", "normal", "roughness"].map(async (kind) => {
        const map = await textures.loadAsync(path + kind + ".webp");
        maps.push(map);
        map.wrapS = map.wrapT = T.RepeatWrapping;
        map.flipY = false;
        map.repeat.setScalar(1 / meta.tile_m);
        map.anisotropy = 4;
        if (kind === "basecolor") map.colorSpace = T.SRGBColorSpace;
        return map;
      }),
    );
    if (!material.userData.users) {
      for (const map of loaded) map.dispose();
      return;
    }
    [material.map, material.normalMap, material.roughnessMap] = loaded;
    material.normalScale.y = -1;
    material.color.set(0xffffff);
    material.roughness = 1;
    material.needsUpdate = true;
  }
  install().catch((e) => {
    document.querySelector("#error").textContent = "Texture " + id + " failed to load";
    console.error(e);
  });
}

export function lighting(scene, renderer) {
  // A sky gradient supplies both the background and specular reflections.
  const pixels = new Uint8Array(256 * 128 * 4);
  const stops = [0x454441, 0x626467, 0x89968e, 0xcedeee, 0x82add8, 0x477ac0].map((c) => new T.Color(c));
  for (let y = 0; y < 128; y++) {
    const f = Math.max(0, Math.min(4.999, (y - 63) * 0.055 + 3));
    const c = stops[Math.floor(f)].clone().lerp(stops[Math.floor(f) + 1], f % 1);
    for (let x = 0; x < 256; x++) pixels.set([c.r * 255, c.g * 255, c.b * 255, 255], 4 * (y * 256 + x));
  }
  const sky = new T.DataTexture(pixels, 256, 128);
  sky.mapping = T.EquirectangularReflectionMapping;
  sky.magFilter = T.LinearFilter;
  sky.needsUpdate = true;
  scene.background = scene.environment = sky;
  scene.environmentIntensity = 0.48;
  // Batch fixture changes as uniform updates. Seed both types before the
  // first draw so even the first streamed fixture won't change shader keys.
  const limit = 12;
  renderer.lighting = new DynamicLighting({ maxPointLights: limit, maxSpotLights: limit });
  const pool = [new T.PointLight(0xffffff, 0), new T.SpotLight(0xffffff, 0)];
  scene.add(...pool, pool[1].target);
  return (groups, camera) => {
    const candidates = [];
    for (const group of groups) {
      if (!group.visible) continue;
      for (const spec of group.userData.lights) {
        const pos = new T.Vector3(...spec.local).multiply(group.scale).add(group.position);
        const distance = pos.distanceTo(camera.position);
        if (distance < 80) candidates.push({ spec, pos, distance });
      }
    }
    candidates.sort((a, b) => a.distance - b.distance);
    // Keep a fixed upper bound on local lights even on the WebGL backend.
    const active = candidates.slice(0, limit);
    for (const lamp of pool) lamp.intensity = 0;
    for (const { spec, pos, distance } of active) {
      const spot = spec.cone_deg !== undefined;
      let light = pool.find((l) => l.intensity === 0 && !!l.isSpotLight === spot);
      if (!light) {
        light = spot ? new T.SpotLight() : new T.PointLight();
        pool.push(light);
        scene.add(light);
        if (spot) scene.add(light.target);
      }
      light.position.copy(pos);
      light.color.setRGB(...spec.rgb.map((v) => v / 255), T.SRGBColorSpace);
      light.distance = spec.range_m;
      light.intensity = spec.energy * Math.min(1, (80 - distance) / 30);
      if (spot) {
        light.angle = T.MathUtils.degToRad(spec.cone_deg);
        light.target.position.copy(pos).y--;
      }
    }
  };
}
