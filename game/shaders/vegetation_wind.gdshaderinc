// UV2 holds sway and flutter amplitudes in metres. All surfaces on one
// plant share an origin. Upright instances can rotate and scale uniformly.
global uniform vec2 vegetation_wind;

vec3 plant_motion(vec3 position, vec3 normal, vec2 weights, mat4 model, float t) {
	float phase = dot(model[3].xz, vec2(0.137, 0.091));
	float gust = 0.55 + 0.45 * sin(0.21 * t + 0.3 * phase);
	float sway = 0.45 + 0.36 * sin(0.93 * t + phase) + 0.19 * sin(1.61 * t + 1.7 * phase);
	vec2 drift = vegetation_wind * weights.x * sway * gust;
	vec3 local = transpose(mat3(model)) * vec3(drift.x, 0.0, drift.y);
	float flutter = sin(4.3 * t + 3.0 * phase + dot(position, vec3(1.9, 1.3, 2.3)));
	return local / dot(model[0].xyz, model[0].xyz)
		+ normal * weights.y * flutter * (0.6 + 0.4 * gust) * length(vegetation_wind);
}
