#include "meshopt_decoder.h"

#include "meshoptimizer.h"

#include <godot_cpp/core/class_db.hpp>
#include <godot_cpp/core/error_macros.hpp>

namespace godot {

void MeshoptDecoder::_bind_methods() {
	ClassDB::bind_static_method("MeshoptDecoder", D_METHOD("decode_gltf_buffer", "source", "count", "stride", "mode", "filter"), &MeshoptDecoder::decode_gltf_buffer, DEFVAL(String("NONE")));
}

PackedByteArray MeshoptDecoder::decode_gltf_buffer(const PackedByteArray &p_source, int64_t p_count, int64_t p_stride, const String &p_mode, const String &p_filter) {
	PackedByteArray out;
	// The checks below mirror the decoder's assert() preconditions, so bad
	// input is an error here instead of undefined behaviour in release builds.
	ERR_FAIL_COND_V_MSG(p_count < 0 || p_count > (1 << 28), out, "meshopt: count out of range.");
	ERR_FAIL_COND_V_MSG(p_stride <= 0 || p_stride > 256, out, "meshopt: stride out of range.");
	ERR_FAIL_COND_V_MSG(p_source.is_empty(), out, "meshopt: empty source.");

	const size_t count = size_t(p_count);
	const size_t stride = size_t(p_stride);
	const unsigned char *src = p_source.ptr();
	const size_t src_size = size_t(p_source.size());

	ERR_FAIL_COND_V(out.resize(int64_t(count * stride)) != OK, PackedByteArray());
	unsigned char *dst = out.ptrw();

	int res;
	if (p_mode == "ATTRIBUTES") {
		ERR_FAIL_COND_V_MSG(stride % 4 != 0, PackedByteArray(), "meshopt: ATTRIBUTES stride must be a multiple of 4.");
		res = meshopt_decodeVertexBuffer(dst, count, stride, src, src_size);
	} else if (p_mode == "TRIANGLES") {
		ERR_FAIL_COND_V_MSG(stride != 2 && stride != 4, PackedByteArray(), "meshopt: TRIANGLES stride must be 2 or 4.");
		ERR_FAIL_COND_V_MSG(count % 3 != 0, PackedByteArray(), "meshopt: TRIANGLES count must be a multiple of 3.");
		res = meshopt_decodeIndexBuffer(dst, count, stride, src, src_size);
	} else if (p_mode == "INDICES") {
		ERR_FAIL_COND_V_MSG(stride != 2 && stride != 4, PackedByteArray(), "meshopt: INDICES stride must be 2 or 4.");
		res = meshopt_decodeIndexSequence(dst, count, stride, src, src_size);
	} else {
		ERR_FAIL_V_MSG(PackedByteArray(), "meshopt: unknown mode '" + p_mode + "'.");
	}
	ERR_FAIL_COND_V_MSG(res != 0, PackedByteArray(), "meshopt: malformed buffer data (" + itos(res) + ").");

	if (p_filter.is_empty() || p_filter == "NONE") {
		return out;
	}
	ERR_FAIL_COND_V_MSG(p_mode != "ATTRIBUTES", PackedByteArray(), "meshopt: filters apply only to ATTRIBUTES.");
	if (p_filter == "OCTAHEDRAL") {
		ERR_FAIL_COND_V_MSG(stride != 4 && stride != 8, PackedByteArray(), "meshopt: OCTAHEDRAL stride must be 4 or 8.");
		meshopt_decodeFilterOct(dst, count, stride);
	} else if (p_filter == "QUATERNION") {
		ERR_FAIL_COND_V_MSG(stride != 8, PackedByteArray(), "meshopt: QUATERNION stride must be 8.");
		meshopt_decodeFilterQuat(dst, count, stride);
	} else if (p_filter == "EXPONENTIAL") {
		meshopt_decodeFilterExp(dst, count, stride); // stride % 4 == 0 already checked
	} else if (p_filter == "COLOR") {
		ERR_FAIL_COND_V_MSG(stride != 4 && stride != 8, PackedByteArray(), "meshopt: COLOR stride must be 4 or 8.");
		meshopt_decodeFilterColor(dst, count, stride);
	} else {
		ERR_FAIL_V_MSG(PackedByteArray(), "meshopt: unknown filter '" + p_filter + "'.");
	}
	return out;
}

} // namespace godot
