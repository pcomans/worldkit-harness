// Only panes may write ALPHA. Godot sorts the whole shader as transparent
// even when a runtime branch would leave opaque fragments untouched.
shader_type spatial;
render_mode skip_vertex_transform, blend_mix, depth_draw_never, cull_back, diffuse_burley, specular_schlick_ggx;

#define TILE_GLASS
uniform float opacity;
#include "res://shaders/tile_surface.gdshaderinc"
