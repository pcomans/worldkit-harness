// Safari can still charge the page for a destroyed camera texture when the next size
// arrives. Reuse the ones Bevy clears and draws over on every frame. wgpu calls destroy
// after the last use is submitted, so the next draw follows it on the same device queue.
export function reuseTargets(device) {
  const create = device.createTexture.bind(device);
  const idle = new Map();
  const limit = 120 * 1024 * 1024;
  let bytes = 0;

  function take(texture) {
    const entry = idle.get(texture);
    idle.delete(texture);
    clearTimeout(entry.timer);
    bytes -= entry.bytes;
    return texture;
  }

  device.createTexture = (d) => {
    if (d.label !== "main_texture_a" && d.label !== "main_texture_b" && d.label !== "view_depth_texture") return create(d);
    const pixel = d.format === "rgba16float" ? 8 : ["rgba8unorm-srgb", "depth32float"].includes(d.format) ? 4 : 0;
    if (!pixel || (d.mipLevelCount ?? 1) !== 1 || (d.sampleCount ?? 1) !== 1 || (d.size.depthOrArrayLayers ?? 1) !== 1)
      return create(d);
    const size = d.size.width * d.size.height * pixel;
    if (!size || size > limit) return create(d);

    // wgpu supplies plain dictionaries. Include usage and view formats as well as size.
    const key = JSON.stringify(d);
    for (const [texture, entry] of idle) if (entry.key === key) return take(texture);

    const texture = create(d);
    const destroy = texture.destroy.bind(texture);
    const release = () => {
      take(texture);
      destroy();
    };
    texture.destroy = () => {
      if (idle.has(texture)) return;
      while (bytes + size > limit) idle.values().next().value.release();
      idle.set(texture, { key, bytes: size, release, timer: setTimeout(release, 11000) });
      bytes += size;
    };
    return texture;
  };
  device.lost.then(() => {
    for (const entry of idle.values()) entry.release();
  });
}
