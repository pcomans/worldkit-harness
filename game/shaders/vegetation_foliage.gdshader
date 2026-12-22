shader_type spatial;
render_mode cull_disabled, depth_draw_opaque;
#include "vegetation_wind.gdshaderinc"

uniform sampler2D albedo_texture : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
uniform vec4 tint : source_color = vec4(1.0);
uniform float alpha_cutoff : hint_range(0.05, 0.95) = 0.45;

void vertex() {
	VERTEX += plant_motion(VERTEX, NORMAL, UV2, MODEL_MATRIX, TIME);
}

void fragment() {
	vec4 leaf = texture(albedo_texture, UV);
	ALBEDO = leaf.rgb * tint.rgb * COLOR.rgb;
	ROUGHNESS = 0.82;
	SPECULAR = 0.3;
	BACKLIGHT = vec3(0.16, 0.2, 0.07);
	// Keep the authored crown normal on both sides of a leaf card.
	if (!FRONT_FACING) {
		NORMAL = -NORMAL;
	}
	// Keep a far crown as full as a near one: each smaller mip averages a
	// leaf's edge with the gaps around it, so its alpha falls under the
	// cutoff and the leaf vanishes; raised by a quarter per mip level (the
	// level the texel footprint gives) it keeps about the coverage it had.
	vec2 texel = UV * vec2(textureSize(albedo_texture, 0));
	float footprint = max(length(dFdx(texel)), length(dFdy(texel)));
	ALPHA = leaf.a * (1.0 + 0.25 * max(0.0, log2(footprint)));
	ALPHA_SCISSOR_THRESHOLD = alpha_cutoff;
}
