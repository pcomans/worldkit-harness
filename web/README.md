# WorldKit web preview, an earlier experiment

The browser version of WorldKit is now the [Bevy player](../player/README.md).

[Unsupported experiment](AGENTS.md). Web-specific code, dependencies and
build output live here. The preview reads native scripts and textures from
`../game/`, tile readers and grid math from `../pipeline/`, and a built tiles
directory supplied at launch.

Use Node 26.9+, Godot 4.7.2 with matching web export templates and a trusted
WorldKit format 8 tiles directory. From the repository root with the project
environment loaded, run the following commands. The build uses WH_GODOT
or godot on PATH. Rebuild after changing the Godot scripts.

```sh
node tools/machine-lock.mjs run --name=three-physics -- node web/build-physics.mjs
cd web
npm ci
npm start -- /path/to/out/tiles
```

Open http://127.0.0.1:4178/ in a WebGPU browser. The server binds to loopback.
Set PORT to change the port. Restart after viewer changes. Three.js falls
back to WebGL 2 if WebGPU initialization fails.

The renderer targets up to 60 frames per second during play and refreshes
a stationary view about five times per second. WebGPU waits for the previous
frame to finish before submitting another. Input and tile streaming continue
during that wait. The drawing buffer is limited to the pixel count of 1080p,
so large displays can look softer. Hidden tabs skip rendering.

You start on foot beside the cars at the first world start. Click to capture
the mouse and press Escape to release it, or drag to look. WASD or the arrow
keys move, Shift runs, Space fires the jetpack and C drops. E and Q raise
and lower jetpack speed. F enters the nearest car within reach or gets out.
W/S drive, A/D steer and Space applies the handbrake. The coordinates follow
the player or driven car. The terrain button switches unknown ground between
pink and gray without changing collision or tile data. Street View and
Google Earth open the current camera view in a new tab using WorldKit's
ViewLinks. Press Escape to release the mouse before clicking a button.

### Streaming

Workers read the two implicit roots and index the subtree files before
streaming GLBs. The bundle uses the pipeline's readSubtree and readTile
with browser equivalents of their Node dependencies. Geometry is transferred
to Three.js as typed arrays.

The loader selects T0–T4 within 10 km of the player or driven car, using
distance to each tile rectangle, a two-second look-ahead, WorldKit's level
priorities, error thresholds and hysteresis. A parent covers its children
until all available siblings are built. Moving the origin repositions
resident geometry. Unknown cells have a separate flat surface at zero.

The loader retries failed downloads twice and refetches rejected GLBs
once. A failed coarse tile keeps its parent where available and marks the
gap in red. Index and finest-level failures stop streaming. Reload to retry.
Run `node --test *.test.js` from this directory to check selection,
coverage, prediction and frame scheduling.

### Simulation

The build stages the native player, jet visual, camera and car controllers,
collision layers and physics settings under the ignored build directory.
The Godot WebAssembly iframe initializes WebGL 2 with 3D drawing disabled.
A worker decodes nearby T0 colliders from the same GLB bytes. Godot handles
the capsule, hulls, wheel contacts and suspension. It sends mesh surfaces
and standard material parameters once at spawn. Three.js follows each
part's visibility and transform and the active PlayerCamera or ChaseCamera.

The simulation keeps its own spawn-relative frame. Water and edge guards
and native fall recovery are absent. Fast travel can outrun collider loading
on slow devices. Reload if you fall off the map.

### Appearance and scope

The viewer uses roughness and metallic factors, a procedural sky, directional
shadows, image-based lighting and up to twelve nearby architectural fixtures.
For tiles with multiple materials, the worker packs the same positions and
indices into one extra mesh for the shadow pass. This trades buffer memory
for fewer draw calls. It assumes solid, double-sided casters. Materials
with cutouts or vertex displacement would need separate handling.
At T0 the server creates 256 px previews of the original swatch maps on demand.
Other levels use palette colors. Glass, water, lighting and postprocessing
are approximations. The renderer does not implement the complete Forward+
profile. Browser requests have overall timeouts without native stall tracking
or cancellation of obsolete fetches. The browser validates a subset of native
format checks and builds whole meshes without Godot's frame budget.
