#pragma once

#include <godot_cpp/classes/ref_counted.hpp>
#include <godot_cpp/variant/packed_byte_array.hpp>
#include <godot_cpp/variant/string.hpp>

namespace godot {

// Decodes one EXT_meshopt_compression / KHR_meshopt_compression bufferView.
// Static only: MeshoptDecoder.decode_gltf_buffer(source, count, stride, mode, filter)
class MeshoptDecoder : public RefCounted {
	GDCLASS(MeshoptDecoder, RefCounted)

protected:
	static void _bind_methods();

public:
	// mode: "ATTRIBUTES" | "TRIANGLES" | "INDICES"
	// filter: "" | "NONE" | "OCTAHEDRAL" | "QUATERNION" | "EXPONENTIAL" | "COLOR"
	// Returns count * stride bytes, or an empty array (and an engine error) on failure.
	static PackedByteArray decode_gltf_buffer(const PackedByteArray &p_source, int64_t p_count, int64_t p_stride, const String &p_mode, const String &p_filter);
};

} // namespace godot
