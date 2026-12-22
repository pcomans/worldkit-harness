// The one list of node tests declared not to pass.
//
// - KNOWN_RED: a fault of ours, or a thing we mean to have and do not yet,
//   with its ticket. Its test is node's own todo, which still runs and does
//   not fail the run: test(id, { todo: "KNOWN RED <ticket>" }, fn). When it
//   passes, take it off the list.
// - SKIPPED: a thing we never intend to build, with the reason. Its test
//   never runs: test(id, { skip: "NOT RUN: <reason>" }). "Not yet" is a
//   known red, never a skip.
//
// Most entries are translated Cesium tests, registered with cesiumTest
// (tests/cesium/support.mjs), which gives node the todo or skip. The Godot
// tests' known reds are in tools/godot-tests.mjs (each entry's red).

/** { id, ticket, failure (its error's first line) } */
export const KNOWN_RED = [
  { id: "implicit-subtree.ill-formed-refused", ticket: "PHP-255", failure: "AssertionError [ERR_ASSERTION]: no tileAvailability: read, not refused (tileAvailability undefined)" },
  { id: "implicit-subtree.bitstream-length", ticket: "PHP-255", failure: "AssertionError [ERR_ASSERTION]: tile bits in 682 bytes: read, not refused (tileAvailability {\"bitstream\":0,\"availableCount\":2})" },
  { id: "implicit-subtree.available-count", ticket: "PHP-275", failure: "Error: a child bitstream (FF 02 ...) without availableCount: read, not refused" },
  { id: "implicit-subtree.exact-bytes", ticket: "PHP-255", failure: "Error: bitstreams at bytes 0 and 1 of one buffer: read, not refused" },
  { id: "implicit-subtree.outside-refused", ticket: "PHP-246", failure: "AssertionError [ERR_ASSERTION]: answered, not refused: available(0, 1, 1): x 1 at level 0 = false; available(2, 12, 1): x 12 at level 2 = false; available(12, 16, 14): level 12 of 5 = false; available(5, 0, 0): tile bit 341 of 341 = false; childSubtree(32, 0): child bit 1024 of 1024 = false; childSubtree(-1, 0) = false; childSubtree(0, -1) = false; childSubtree(65536, 0) = false; childSubtree(0, 65536) = false" },
  { id: "implicit.coords-outside-grid-refused", ticket: "PHP-254", failure: "AssertionError [ERR_ASSERTION]: contentUri(0, 4, 0): x 4 at level 0 (two columns): answered \"e/t/0/3/0.glb\", not refused" },
  { id: "maths.rect-out-of-range-refused", ticket: "PHP-259", failure: "AssertionError [ERR_ASSERTION]: Missing expected exception: west 360° (2π)" },
  { id: "maths.rect-points-across-180", ticket: "PHP-260", failure: "AssertionError [ERR_ASSERTION]: points 2° either side of 180°: the box is 4° wide (1600 columns)" },
  { id: "subtree.tile-outside-refused", ticket: "PHP-246", failure: "Error: level 0, above the subtree's root at level 2: answered true, not refused" },
  { id: "subtree.view-without-byte-offset", ticket: "PHP-247", failure: "AssertionError [ERR_ASSERTION]: tile 0 read as available (offset 0), not as another bit" },
  { id: "subtree.missing-content-availability", ticket: "PHP-275", failure: "Error: a subtree without contentAvailability: read, not refused; a subtree with two contentAvailability entries: read, not refused" },
  { id: "subtree.unused-external-buffer", ticket: "PHP-275", failure: "Error: an unused external buffer beside the internal one: read, not refused; the subtree's one buffer external: read, not refused" },
  { id: "subtree.legacy-buffer-view-refused", ticket: "PHP-275", failure: "Error: availability named by bufferView, not bitstream: crashed (TypeError: Cannot read properties of undefined (reading 'byteOffset')), naming nothing" },
  { id: "glb.bin-padding-refused", ticket: "PHP-275", failure: "Error: a BIN chunk 4 bytes longer than buffer 0: read, not refused" },
  { id: "meshopt.malformed-kept", ticket: "PHP-265", failure: "AssertionError [ERR_ASSERTION]: meshes() on a malformed POSITION meshopt view, not refused naming it: byteStride 4, count 2^62 + 4: threw RangeError, naming nothing; byteStride 4, count 2^61: threw RangeError, naming nothing; count 0: threw Error, not the reader's own refusal; count −1: threw RangeError, naming nothing; byteStride 0: threw RuntimeError, not the reader's own refusal; byteStride −4: threw RangeError, naming nothing; byteOffset + byteLength past 2^63: threw RangeError, naming nothing" },
  { id: "quant.malformed-accessor-kept", ticket: "PHP-265", failure: "AssertionError [ERR_ASSERTION]: meshes() on a malformed POSITION accessor, not refused naming it: count 2^62 + 2: threw RangeError, naming nothing; count 2^61: threw RangeError, naming nothing; count 0: read quietly (0 ground points, 0 unlike the good tile's; 16 triangles, 144 corner numbers not finite); count −1: threw RangeError, naming nothing; count 1e20: threw RangeError, naming nothing; count 2^63: threw RangeError, naming nothing; count one past its view: threw RangeError, naming nothing; accessor byteOffset −8: threw RangeError, naming nothing; view byteOffset −8: threw RangeError, naming nothing; both offsets 2^63: threw RangeError, naming nothing; byteStride 2, smaller than one element: read quietly (13 ground points, 11 unlike the good tile's; 16 triangles, 0 corner numbers not finite)" },
  { id: "quant.normal-int8-rule", ticket: "PHP-266", failure: "Error: normal 1 (-128,0,0)[0]: -1.0078740157480315 is not within 1e-12 of -1 (off by 0.007874015748031482)" },
  { id: "glb.required-extension-refused", ticket: "PHP-263", failure: "Error: NOT_supported_extension used and required: read, not refused; KHR_meshopt_compression used and required: read, not refused; WEB3D_quantized_attributes used and required: read, not refused; KHR_draco_mesh_compression used and required: read, not refused; BENTLEY_materials_line_style used: read, not refused; KHR_lights_punctual used: read, not refused; KHR_texture_basisu used and required: read, not refused; KHR_gaussian_splatting_compression_spz_2 used and required: read, not refused" },
  { id: "metadata.table-without-extension", ticket: "PHP-270", failure: "AssertionError [ERR_ASSERTION]: Missing expected exception: feature ids naming property table 0, no EXT_structural_metadata" },
  { id: "gltf.cesium-rtc-refused", ticket: "PHP-275", failure: "Error: a tile carrying CESIUM_RTC: read, not refused" },
  { id: "quant.attribute-types-refused", ticket: "PHP-267", failure: "Error: NORMAL as normalized UNSIGNED_BYTE: read, not refused; NORMAL as normalized SHORT: read, not refused; a TEXCOORD_0: read, not refused; NORMAL as BYTE, not normalized: read, not refused; NORMAL typed VEC2: read, not refused" },
  { id: "quant.index-types-refused", ticket: "PHP-267", failure: "Error: indices typed VEC2: read, not refused; indices of BYTE: read, not refused; indices normalized: read, not refused" },
  { id: "quant.index-out-of-range-refused", ticket: "PHP-265", failure: "Error: index 13 of 13 vertices: read, not refused; index 65535 of 13 vertices: read, not refused" },
  { id: "metadata.string-offsets-refused", ticket: "PHP-265", failure: "Error: offset type UINT8: read, not refused; offset type UINT64: read, not refused; offset type \"NONSENSE\": read, not refused; offset type \"\": read, not refused; offsets not ascending: read, not refused; offsets descending, within the values: read, not refused; the last offset past the values: read, not refused" },
  { id: "metadata.feature-id-sets", ticket: "PHP-267", failure: "Error: _FEATURE_ID_0 typed VEC2: read, not refused; _FEATURE_ID_0 normalized: read, not refused; feature ids naming attribute 2 (no _FEATURE_ID_2): read, not refused" },
  { id: "metadata.view-without-extension", ticket: "PHP-270", failure: "Error: a property attribute without EXT_structural_metadata: read, not refused" },
  { id: "metadata.property-type-names", ticket: "PHP-275", failure: "Error: a column of type \"invalid\": read, not refused" },
  { id: "glb.primitive-without-indices", ticket: "PHP-275", failure: "Error: a tile whose primitives have no indices: crashed (TypeError: Cannot read properties of undefined (reading 'componentType')), naming nothing; the ground's index accessor without a bufferView: crashed (TypeError: Cannot read properties of undefined (reading 'extensions')), naming nothing" },
];

/** { id, reason } */
export const SKIPPED = [];
