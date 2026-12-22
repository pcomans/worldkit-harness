// The one vertex path of everything the world draws: the tiles and the
// unknown surface (WorldLoader, docs/TILES3D_LOADER.md, Moving origin). A
// node's own numbers are its tile's frame, as the format decodes them: base
// steps east (x) and south (z) of the tile's north-west corner, metres up
// (y). Two values put them in the scene, scene = (own + k) * tiles_s: k the
// tile's corner in whole base steps from the scene frame's origin, worked
// out in 64-bit from the tile's address and the frame (as Cesium places a
// tile relative to its georeference); tiles_s (a global) the frame's metres
// a base step east-west and north-south (1 up). The frame's origin is a
// level-0 tile corner (EarthFrame.scene_at), so every k is a multiple of
// 2^13 base steps, exact in float32 to 2^37: on a side two tiles of one
// level share, own side + k_a and 0 + k_b are the same number, and the same
// operations give the same bits.
//
// k reaches the shader through the node's own transform, no per-node
// uniform (an instance uniform takes 16 slots of the global buffer a node:
// Compatibility's 4096 slots hold 256 nodes, measured refused on
// shadow_test:gl_compatibility): the transform's origin is k * tiles_s in
// float64 rounded once to float32 (WorldLoader.tile_xform), and k is that
// divided by tiles_s and rounded to its multiple of 2^13. The division's
// error is a few base steps at most within the draw distance and the re-base
// distance (float32's 2^-24 of under 2^26 steps), far from the 2^12 that
// would round wrong. A re-base sets every node's transform and tiles_s
// anew. The transform serves culling and collision too; its basis (the
// scale tiles_s) is not used here: skip_vertex_transform.
global uniform vec3 tiles_s;

// The tile's corner k (whole base steps from the frame's origin, y 0) from
// the node's model matrix.
vec3 tile_k(mat4 model) {
	return vec3(round(model[3].x / tiles_s.x / 8192.0) * 8192.0, 0.0, round(model[3].z / tiles_s.z / 8192.0) * 8192.0);
}

// A node's own position in view space (the shader's VERTEX with
// skip_vertex_transform), `model` its MODEL_MATRIX.
vec3 tile_to_view(vec3 own, mat4 model, mat4 view) {
	vec3 scene = (own + tile_k(model)) * tiles_s;
	return (view * vec4(scene, 1.0)).xyz;
}

// A normal in view space: the scale's inverse transpose (1 / s per axis),
// then the view's rotation.
vec3 tile_normal_to_view(vec3 normal, mat4 view) {
	return normalize((view * vec4(normal / tiles_s, 0.0)).xyz);
}

// A tangent or binormal in view space: a direction along the surface,
// scaled as positions are (s per axis), then the view's rotation. With
// skip_vertex_transform the engine leaves TANGENT and BINORMAL as the mesh
// has them; a normal map (none is drawn today) reads them.
vec3 tile_direction_to_view(vec3 direction, mat4 view) {
	return normalize((view * vec4(direction * tiles_s, 0.0)).xyz);
}
