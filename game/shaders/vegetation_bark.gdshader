shader_type spatial;
#include "vegetation_wind.gdshaderinc"

uniform sampler2D albedo_texture : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform vec4 tint : source_color = vec4(1.0);

void vertex() {
	VERTEX += plant_motion(VERTEX, NORMAL, UV2, MODEL_MATRIX, TIME);
}

void fragment() {
	ALBEDO = texture(albedo_texture, UV).rgb * tint.rgb * COLOR.rgb;
	ROUGHNESS = 0.95;
	SPECULAR = 0.25;
}
