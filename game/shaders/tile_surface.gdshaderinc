#include "res://shaders/tile.gdshaderinc"

uniform vec4 albedo : source_color;
uniform float roughness : hint_range(0.0, 1.0);
uniform bool vertex_colour;
uniform bool textured;
uniform sampler2D albedo_map : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D normal_map : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D roughness_map : hint_roughness_r, filter_linear_mipmap_anisotropic, repeat_enable;
uniform float tile_m = 1.0;
// The roughness map's mean (texture.json): the loader checks a tile's
// factor against it; not drawn.
uniform float roughness_mean = 0.5;

// The surface bytes (0 to 255) of the vertex's group, flat over a triangle.
varying flat vec2 surface_bytes;
// The vertex in its tile's own metres (east, up, south from the tile's
// north-west corner) and its normal in those axes, for the maps.
varying vec3 own_m;
varying vec3 own_normal;

// A surface byte's value, or `own` where it is 0.
float surface_value(float byte, float own) {
	return byte > 0.5 ? (byte - 1.0) / 254.0 : own;
}

void vertex() {
	if (vertex_colour && !OUTPUT_IS_SRGB) {
		COLOR.rgb = mix(pow((COLOR.rgb + vec3(0.055)) * (1.0 / (1.0 + 0.055)), vec3(2.4)), COLOR.rgb * (1.0 / 12.92), lessThan(COLOR.rgb, vec3(0.04045)));
	}
	surface_bytes = vertex_colour ? round(CUSTOM0.rg * 255.0) : vec2(0.0);
	own_m = VERTEX * tiles_s;
	own_normal = NORMAL / tiles_s;
	VERTEX = tile_to_view(VERTEX, MODEL_MATRIX, VIEW_MATRIX);
	NORMAL = tile_normal_to_view(NORMAL, VIEW_MATRIX);
	TANGENT = tile_direction_to_view(TANGENT, VIEW_MATRIX);
	BINORMAL = tile_direction_to_view(BINORMAL, VIEW_MATRIX);
}

void fragment() {
	ALBEDO = vertex_colour ? albedo.rgb * COLOR.rgb : albedo.rgb;
	METALLIC = surface_value(surface_bytes.y, 0.0);
	SPECULAR = 0.5;
#ifdef TILE_GLASS
	// More of the sky and less of the background at grazing angles.
	ALPHA = mix(opacity, 1.0, pow(1.0 - clamp(dot(NORMAL, VIEW), 0.0, 1.0), 5.0));
#endif
	ROUGHNESS = surface_value(surface_bytes.x, roughness);
	if (textured) {
		vec3 n = normalize(own_normal);
		vec2 uv;
		vec3 right;
		vec3 up;
		if (abs(n.y) < 0.70710678) {
			vec2 h = normalize(n.xz);
			right = vec3(h.y, 0.0, -h.x);
			up = vec3(0.0, 1.0, 0.0);
			uv = vec2(dot(own_m, right), -own_m.y) / tile_m;
		} else {
			right = vec3(1.0, 0.0, 0.0);
			up = vec3(0.0, 0.0, -1.0);
			uv = own_m.xz / tile_m;
		}
		ALBEDO = albedo.rgb * texture(albedo_map, uv).rgb;
		ROUGHNESS = texture(roughness_map, uv).r;
		METALLIC = 0.0;
		// The normal map (OpenGL: green up the image), its z rebuilt from x
		// and y (a two-channel import keeps only those).
		vec2 nxy = texture(normal_map, uv).rg * 2.0 - 1.0;
		vec3 nm = vec3(nxy, sqrt(max(0.0, 1.0 - dot(nxy, nxy))));
		vec3 t_view = normalize((VIEW_MATRIX * vec4(right, 0.0)).xyz);
		vec3 b_view = normalize((VIEW_MATRIX * vec4(up, 0.0)).xyz);
		NORMAL = normalize(t_view * nm.x + b_view * nm.y + NORMAL * nm.z);
	}
}
