# meshopt_decoder (GDExtension)

One function for the GDScript GLB reader: decode an `EXT_meshopt_compression`
(or `KHR_meshopt_compression`) bufferView.

```gdscript
var out: PackedByteArray = MeshoptDecoder.decode_gltf_buffer(src, count, byte_stride, mode, filter)
# mode:   "ATTRIBUTES" | "TRIANGLES" | "INDICES"
# filter: "NONE" (or "") | "OCTAHEDRAL" | "QUATERNION" | "EXPONENTIAL" | "COLOR"
# returns count * byte_stride bytes; on bad input an empty array and an engine error.
```

`src` is the compressed slice (`buffer`, `byteOffset`, `byteLength` of the extension object).
Semantics follow the npm `meshoptimizer` JS `decodeGltfBuffer`: ATTRIBUTES ->
`meshopt_decodeVertexBuffer`, TRIANGLES -> `meshopt_decodeIndexBuffer`, INDICES ->
`meshopt_decodeIndexSequence`, then the filter in place.

## Sources

- `src/`: the binding (`MeshoptDecoder`, a RefCounted with one static method).
- `thirdparty/meshoptimizer/`: decoder-only files of meshoptimizer **v1.3**
  (tag `v1.3`, commit `9e1f07b159d3cb777f1c67ed31fc11fd117986f4`), unmodified:
  `vertexcodec.cpp`, `indexcodec.cpp`, `vertexfilter.cpp`, `meshoptimizer.h`, `LICENSE.md` (MIT).

## Build

Tools used (checked 2026-11; the build uses `build_profile.json`, so give it its own godot-cpp
checkout: the generated bindings depend on the profile):

| tool | version | why |
|---|---|---|
| Godot | 4.7.2.stable.official | target engine |
| godot-cpp | 10.0.0-stable (`507ed9d8`), `api_version=4.7` | latest release; supports 4.3+ |
| Emscripten | 4.0.20 | what the official 4.7 web templates are built with (`godotengine/build-containers` `Dockerfile.web`, branch 4.7; the template's `godot.js` reports `4.0.20`). A side module must match the main module's emsdk. |
| SCons | 4.11.1 | |
| Apple clang | Xcode command line tools | macOS arm64 |
| GCC | 15.2 | Linux x86-64 |

```sh
export GODOT_CPP=/path/to/godot-cpp          # 10.0.0-stable checkout (builds its objects there)
export MESHOPT_BUILD_DIR=/path/to/scratch     # this addon's objects + SCons db (outside the repo)
export EMSDK_ENV=/path/to/emsdk/emsdk_env.sh  # emsdk 4.0.20, web only
./build.sh macos   # bin/libmeshopt_decoder.macos.template_{debug,release}.arm64.dylib
./build.sh linux   # bin/libmeshopt_decoder.linux.template_{debug,release}.x86_64.so
./build.sh web     # bin/libmeshopt_decoder.web.template_{debug,release}.wasm32.nothreads.wasm
```

With no argument or `all`, the script builds the web pair and one desktop
pair based on the host OS. The desktop target is x86-64 on Linux and
arm64 on macOS. Use `linux` for the Linux pair alone. Build on a system
compatible with the target machine. A newer build system may link against
a glibc version unavailable on the target.

`exact_filters=yes` (default) builds `vertexfilter.cpp` without SIMD on native targets: the arm64
NEON 8-bit OCTAHEDRAL filter uses an rsqrt estimate and differs by +-1 from the scalar, wasm and
npm JS decoders in ~2.5% of normal bytes. With it, desktop and web output are byte-identical.

A clean build of the macOS and web libraries takes ~25 s on an M-series Mac. The binaries in `bin/` are build
output and are not committed (see `.gitignore`): the repository tracks no other binaries, they are
rebuilt from pinned sources, and the web one needs a 1.9 GB emsdk anyway. Without them the desktop
game prints `Can't open dynamic library` errors and runs on without the class.
Sizes: ~200 KB each (web release 199,837 B: 39 KB gzip, 30 KB brotli).

## Web export

- Preset: `variant/extensions_support=true` (exports with `web_dlink_nothreads_*.zip`) and
  `variant/thread_support=false`. The `.gdextension` keys are `web.{debug,release}.wasm32.nothreads`.
- No COOP/COEP headers are needed for the nothreads dlink build: it loaded and decoded with
  `crossOriginIsolated == false` from a plain `python3 -m http.server`.
- A preset with `extensions_support=false` refuses to start while this addon is exported
  ("GDExtension libraries are not supported by this engine version"); add
  `addons/meshopt_decoder/*` to that preset's `exclude_filter`.
- Cost of the dlink template over the plain nothreads one (same project, measured): +8.7 MB raw,
  +1.3 MB gzip, +0.84 MB brotli of engine files (a 44 MB `index.side.wasm` beside a 1.5 MB
  `index.wasm`, a 2.9 MB `index.js` instead of 0.28 MB), plus this addon's 0.2 MB (39 KB gzip); ~+140 ms to
  engine start in headless Chrome; 40.3 MB instead of 33.5 MB initial wasm memory.

## Known issue

A fresh `godot --headless --import` of a project that contains any godot-cpp extension registering
a class exits with signal 11 after importing (Godot 4.7.2 official, macOS); the import itself is
done and the next run is clean. Seeding `.godot/extension_list.cfg` with this `.gdextension` path
before the first import avoids it.
