class_name Vegetation
extends RefCounted
## Share one palette across a set of plants. Treat returned materials as
## immutable. Dropping the palette releases its cache when the set unloads.

const BARK := preload("res://shaders/vegetation_bark.gdshader")
const FOLIAGE := preload("res://shaders/vegetation_foliage.gdshader")

var _materials := {}


func bark(texture: Texture2D, tint := Color.WHITE) -> ShaderMaterial:
	return _material(BARK, texture, tint, 0.0)


func foliage(texture: Texture2D, tint := Color.WHITE, cutoff := 0.45) -> ShaderMaterial:
	return _material(FOLIAGE, texture, tint, cutoff)


func _material(shader: Shader, texture: Texture2D, tint: Color, cutoff: float) -> ShaderMaterial:
	if texture == null:
		push_error("Vegetation: missing texture for %s" % shader.resource_path)
		return null
	var key := [shader, texture, tint, cutoff]
	if not _materials.has(key):
		var mat := ShaderMaterial.new()
		mat.shader = shader
		mat.set_shader_parameter("albedo_texture", texture)
		mat.set_shader_parameter("tint", tint)
		if shader == FOLIAGE:
			mat.set_shader_parameter("alpha_cutoff", cutoff)
		_materials[key] = mat
	return _materials[key]
