// The back-face pass (WorldLoader.set_pink; the hole view and a view shot's
// flag mode): the ground's back faces in one flat colour, unshaded and
// without haze, front faces culled; the same vertex path as the material it
// follows (tile.gdshaderinc).
shader_type spatial;
render_mode skip_vertex_transform, blend_mix, depth_draw_opaque, cull_front, unshaded, fog_disabled;

#include "res://shaders/tile.gdshaderinc"

uniform vec4 albedo : source_color;

void vertex() {
	VERTEX = tile_to_view(VERTEX, MODEL_MATRIX, VIEW_MATRIX);
	NORMAL = tile_normal_to_view(NORMAL, VIEW_MATRIX);
	TANGENT = tile_direction_to_view(TANGENT, VIEW_MATRIX);
	BINORMAL = tile_direction_to_view(BINORMAL, VIEW_MATRIX);
}

void fragment() {
	ALBEDO = albedo.rgb;
}
