extends SceneTree
## Cesium's implicit-tiling tests (the "implicit" group), translated to the
## game's subtree reader (Tiles3DSubtree), its world tree (TreeSource, read
## by EarthLoader.read_source) and its tile reader (Tiles3DGlb): Morton
## and tile indices within a subtree (and their refusals out of range),
## subtree files from cesium-native's tile-id lists, header and JSON
## refusals, bitstream lengths and bit order, availableCount, a tile outside
## the subtree, the roots' implicit tiling (BINARY_TREE and a root with only
## a bounding sphere refused, as Cesium refuses them), tiles without
## content, the file a tile is at, garbage content and a missing subtree
## file refused; our world's roots read, with cesium-native's template
## filling (implicit-loader.tileset-parse). And a contract test of our own
## (no Cesium translation): the subtrees the build's writer writes read
## back (implicit-subtree.writer-round-trip). The build's reader has the same subtree
## tests (tests/cesium-implicit-subtree.test.mjs).
##
##   Godot --headless --path game --script res://tests/cesium_implicit_test.gd -- --scratch=<an empty directory to write in> --worlds=<dir>
##
## --worlds: the edge worlds of tests/cesium/make-worlds.mjs (the writer's
## meshopt files); --scratch: made-up worlds of tests/support/tree_fixture.gd
## are written there. Made-up places only.
##
## Each section is one translated test, named as in docs/CESIUM_TESTS.md.
## Where Cesium refuses, ours must refuse by name (`error` set, every
## question then answered false); where Cesium reads, ours must read with
## the values Cesium gets, and where it does not yet the section fails, a
## known red (declared in tools/godot-tests.mjs). Where ours refuses on
## purpose a form Cesium reads, the section checks the refusal names it,
## and says so. Tests of forms and features with no plan (other volumes and
## grids, multiple contents, metadata, the pre-1.1 extension, JSON and glTF
## subtrees) are not run here: docs/CESIUM_TESTS.md lists them.
##
## Translated from CesiumJS 1.148 (https://github.com/CesiumGS/cesium,
## Copyright 2011-2026 CesiumJS Contributors) and cesium-native v0.67.0
## (https://github.com/CesiumGS/cesium-native, Copyright Cesium GS, Inc. and
## Contributors), Apache License 2.0
## (http://www.apache.org/licenses/LICENSE-2.0): packages/engine/Specs/
## Scene/ImplicitAvailabilityBitstreamSpec.js, ImplicitSubdivisionSchemeSpec.js,
## ImplicitTileCoordinatesSpec.js, ImplicitTilesetSpec.js,
## Implicit3DTileContentSpec.js, Core/MortonOrderSpec.js;
## Cesium3DTiles/test/TestSubtreeAvailability.cpp,
## TestImplicitTilingUtilities.cpp; CesiumGeometry/test/TestAvailability.cpp;
## CesiumTilesetJsonReader/test/TestSubtreeFileReader.cpp;
## Cesium3DTilesSelection/test/TestImplicitQuadtreeLoader.cpp. Changes: our
## readers' API, 3D Tiles 1.1's contentAvailability array, views on
## multiples of 8 bytes, our two roots and subtreeLevels 7 in the worlds;
## where CesiumJS refuses a tile outside the subtree and cesium-native
## answers false, ours must refuse it (asked as CesiumJS asks); a missing
## availableCount and cesium-native's packed views refused by name, on
## purpose; refusals no Cesium test makes (a wrong magic or version, an
## OCTREE root) not asked.

const TestRun := preload("res://tests/support/test_run.gd")
const Fixture := preload("res://tests/support/tree_fixture.gd")
const SECTIONS := ["implicit.morton-relative", "implicit.decode-within-bits",
	"implicit-subtree.constant-availability", "implicit-subtree.bitstream-ids", "implicit-subtree.mixed-constant-bitstream",
	"implicit-subtree.constants-only", "implicit-subtree.ill-formed-refused", "implicit-subtree.quadtree-availability",
	"implicit-subtree.header-refused", "implicit-subtree.not-json-refused",
	"implicit-subtree.bitstream-length", "implicit-subtree.bit-order",
	"implicit-subtree.writer-round-trip", "implicit-subtree.outside-refused",
	"implicit-loader.tileset-parse", "implicit-loader.sphere-refused", "implicit-loader.scheme-refused",
	"implicit-loader.content-unavailable-not-fetched", "implicit-loader.deeper-subtrees", "implicit-loader.children-without-content", "implicit-loader.content-at-template",
	"implicit-loader.garbage-content-refused", "implicit-loader.fetch-failure",
	"implicit-subtree.available-count", "implicit-subtree.exact-bytes.game"]
const COLS := EarthFrame.COLS
## A made-up row in the northern latitudes (about 19.9° N).
const ROW := 40000
## cesium-native's lists (TestSubtreeAvailability.cpp, subtreeLevels 5).
const LEVELS := 5
const BV_AVAILABLE := [[0, 0, 0], [1, 1, 0], [2, 2, 2], [2, 3, 1]]
const BV_UNAVAILABLE := [[1, 1, 1], [1, 0, 0], [2, 0, 2], [2, 3, 0], [3, 0, 4]]
const BV_CHILDREN := [[31, 31], [30, 28], [20, 10], [11, 1]]
const BV_NO_CHILDREN := [[3, 31], [10, 18], [20, 12], [11, 12]]
const P_AVAILABLE := [[0, 0, 0], [1, 0, 0], [1, 1, 0], [2, 2, 2], [2, 3, 2], [2, 0, 0], [3, 1, 0]]
const P_UNAVAILABLE := [[1, 0, 1], [1, 1, 1], [2, 2, 3], [2, 3, 1], [2, 1, 0], [3, 2, 0]]
const P_CHILDREN := [[31, 31], [30, 28], [20, 10], [11, 1]]
const P_NO_CHILDREN := [[31, 30], [31, 28], [21, 11], [11, 12]]

var failures := PackedStringArray()
var run: TestRun
var scratch := ""
var worlds := ""


func _initialize() -> void:
	run = TestRun.start("cesium_implicit_test", SECTIONS, self, func() -> PackedStringArray: return failures, 300.0) as TestRun
	run.main(_body)


func _check(ok: bool, section: String, what: String) -> void:
	if not ok:
		failures.append("%s: %s" % [section, what])


static func _tile_bits(levels: int) -> int:
	return ((1 << (2 * levels)) - 1) / 3


static func _child_bits(levels: int) -> int:
	return 1 << (2 * levels)


## A descriptor ("0"/"1" text) of `n` bits with `indices` set.
static func _bits(n: int, indices: Array) -> String:
	var out := "0".repeat(n)
	for i: int in indices:
		out = out.substr(0, i) + "1" + out.substr(i + 1)
	return out


## The 2D Morton index of (x, y), x's bits at the even places, y's at the
## odd ones (libmorton's morton2D_64_encode, which cesium-native's test
## uses to set its bits): the test's own, not the reader's.
static func _morton_of(x: int, y: int) -> int:
	var out := 0
	for b in 32:
		out |= ((x >> b) & 1) << (2 * b)
		out |= ((y >> b) & 1) << (2 * b + 1)
	return out


## Tile (d, x, y)'s bit in a subtree: the levels above it, (4^d - 1) / 3
## bits, then its Morton index (cesium-native's test's own sum).
static func _index(d: int, x: int, y: int) -> int:
	return ((1 << (2 * d)) - 1) / 3 + _morton_of(x, y)


static func _tiles_of(levels: int, ids: Array) -> String:
	var idx := []
	for t: Array in ids:
		idx.append(_index(t[0], t[1], t[2]))
	return _bits(_tile_bits(levels), idx)


static func _children_of(levels: int, ids: Array) -> String:
	var idx := []
	for c: Array in ids:
		idx.append(_morton_of(c[0], c[1]))
	return _bits(_child_bits(levels), idx)


## The first `n` bits of `bytes` (bit i in byte i / 8 at bit i mod 8).
static func _bits_of_bytes(bytes: Array, n: int) -> String:
	var out := ""
	for i in n:
		out += "1" if (int(bytes[i >> 3]) >> (i & 7)) & 1 == 1 else "0"
	return out


## A subtree file of `levels` levels: tile, content and child descriptors
## ("0"/"1" text, or a constant 0 or 1), as Cesium's test helpers write it
## (tree_fixture.gd, subtree_file).
static func _file(levels: int, tile: Variant, content: Variant, child: Variant) -> PackedByteArray:
	return Fixture.subtree_file({"levels": levels, "tile": tile, "content": content, "child": child})


## The file parsed; its refusal (error) is expected to name `name`.
func _refused(section: String, bytes: PackedByteArray, levels: int, name: String, what: String) -> void:
	run.expect_errors(true)
	var s := Tiles3DSubtree.parse(bytes, levels)
	run.expect_errors(false)
	_check(s.error != "", section, "%s: read, not refused" % what)
	if s.error != "":
		_check(s.error.to_lower().contains(name.to_lower()), section, "%s: refused without naming %s: %s" % [what, name, s.error])
		_check(not s.tile(0, 0, 0) and s.available().is_empty(), section, "%s: refused but still answers" % what)


func _expect_ids(section: String, s: Tiles3DSubtree, available: Array, unavailable: Array, children: Array, no_children: Array, all_tiles: bool, children_on := true) -> void:
	_check(s.error == "", section, "refused: %s" % s.error)
	for t: Array in available:
		_check(s.tile(t[0], t[1], t[2]) and s.content(t[0], t[1], t[2]), section, "tile %s not available with content" % [t])
	for t: Array in unavailable:
		_check(s.tile(t[0], t[1], t[2]) == all_tiles and s.content(t[0], t[1], t[2]) == all_tiles, section, "tile %s: %s, not %s" % [t, s.tile(t[0], t[1], t[2]), all_tiles])
	for c: Array in children:
		_check(s.child_subtree(c[0], c[1]) == children_on, section, "child subtree %s: %s" % [c, s.child_subtree(c[0], c[1])])
	for c: Array in no_children:
		_check(not s.child_subtree(c[0], c[1]), section, "child subtree %s available" % [c])


func _body() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--scratch="):
			scratch = arg.trim_prefix("--scratch=")
		elif arg.begins_with("--worlds="):
			worlds = arg.trim_prefix("--worlds=")
	_morton()
	_subtrees()
	_lengths()
	if worlds == "" or not DirAccess.dir_exists_absolute(worlds.path_join("meridian")):
		failures.append("--worlds=<the edge worlds of tests/cesium/make-worlds.mjs> is required: %s" % worlds)
	else:
		_round_trip()
	_outside()
	if scratch == "" or not DirAccess.dir_exists_absolute(scratch):
		failures.append("--scratch=<an existing directory> is required (the made-up worlds are written there): %s" % scratch)
		return
	await _tileset()
	_not_fetched()
	await _deeper_subtrees()
	await _children_without_content()
	if worlds != "":
		await _content_at_template()
	_garbage()
	await _fetch_failure()
	var by_section := {}
	for f: String in failures:
		by_section[f.get_slice(":", 0)] = int(by_section.get(f.get_slice(":", 0), 0)) + 1
	print("cesium_implicit_test failures by section: %s" % JSON.stringify(by_section))
	print("cesium_implicit_test: %d translated tests run" % SECTIONS.size())


## TestImplicitTilingUtilities.cpp:117, :133; ImplicitTileCoordinatesSpec.js
## :699, :714, :729, :784 (implicit.morton-relative); MortonOrderSpec.js:52
## (implicit.decode-within-bits).
func _morton() -> void:
	const S := "implicit.morton-relative"
	# Morton(2, 3) = 14 (cesium-native's (11,2,3)); (12,5,6) from root
	# (11,2,3) is (1,1,0): Morton 1, tile bit 2; (4,3,2) is child 1 of its
	# parent, Morton(5, 11) = 155, Morton 42 at level 3 is (0, 7), tile 63
	# is level 3 (0, 7). At our largest subtree-relative values (7 levels):
	# Morton(127, 127) = 16383 (the last child bit), tile_index(6, 63, 63) =
	# 5460 (the last tile bit). (The 7-level values are ours, at our subtree
	# size; no Cesium test has them.)
	for c: Array in [[2, 3, 14], [1, 0, 1], [5, 11, 155], [0, 7, 42], [127, 127, 16383], [127, 0, 5461], [0, 127, 10922]]:
		_check(Tiles3DSubtree.morton(c[0], c[1]) == c[2], S, "Morton(%d, %d) = %d, not %d" % [c[0], c[1], Tiles3DSubtree.morton(c[0], c[1]), c[2]])
		_check(Tiles3DSubtree.demorton(c[2]) == Vector2i(c[0], c[1]), S, "decode(%d) = %s" % [c[2], Tiles3DSubtree.demorton(c[2])])
	_check(Tiles3DSubtree.tile_index(1, 1, 0) == 2 and Tiles3DSubtree.tile_index(3, 0, 7) == 63 and Tiles3DSubtree.tile_index(6, 63, 63) == 5460, S, "tile indices %d %d %d" % [Tiles3DSubtree.tile_index(1, 1, 0), Tiles3DSubtree.tile_index(3, 0, 7), Tiles3DSubtree.tile_index(6, 63, 63)])
	_check(Tiles3DSubtree.morton(3, 2) & 3 == 1, S, "(4, 3, 2) is not child 1")
	# The last bits of a 7-level subtree read back where they are.
	var last := Tiles3DSubtree.parse(_file(7, _bits(_tile_bits(7), [0, 5460]), 0, _bits(_child_bits(7), [16383])), 7)
	_check(last.error == "" and last.tile(6, 63, 63) and not last.tile(6, 62, 63) and last.child_subtree(127, 127) and last.child_subtrees() == [Vector2i(127, 127)], S, "the last bits of a 7-level subtree: %s %s %s" % [last.error, last.available(), last.child_subtrees()])
	run.done(S)

	# MortonOrderSpec.js:52: decode2D of -1 and of 2^32 (past 32 bits)
	# throws. Ours (demorton, 16 bits a coordinate) must refuse both (a
	# pushed error naming it), never answer with other coordinates.
	const D := "implicit.decode-within-bits"
	run.expect_errors(true)
	var decoded := [Tiles3DSubtree.demorton(-1), Tiles3DSubtree.demorton(4294967296)]
	var refused := run.expect_errors(false)
	_check(refused.size() == 2, D, "%d refusals for 2 Morton indices out of range, -1 and 2^32 (answers %s; errors %s)" % [refused.size(), decoded, refused])
	run.done(D)


func _subtrees() -> void:
	# TestSubtreeAvailability.cpp:92: tiles constant 1, content and child
	# subtrees constant 0, 5 levels: (4, 3, 1) available, its content not,
	# child subtree Morton(3, 1) not. Left out: cesium-native asks content
	# at (5, 3, 1), a level below the five-level subtree, and gets false,
	# where CesiumJS refuses a level outside the subtree (subtree.tile-
	# outside-refused). Ours checks no level: it answers the constant for
	# any (PHP-248). The content constant is asked inside, at (4, 3, 1).
	const C := "implicit-subtree.constant-availability"
	var c := Tiles3DSubtree.parse(_file(LEVELS, 1, 0, 0), LEVELS)
	_check(c.error == "" and c.tile(4, 3, 1) and not c.content(4, 3, 1) and not c.child_subtree(3, 1), C, "constants read wrong (%s)" % c.error)
	run.done(C)

	# :122, :295: cesium-native's lists of available and unavailable tiles
	# and child subtrees, the bits set by its own Morton sum (_index, not the
	# reader's). Left out: :122's illegal ids, which cesium-native answers
	# false; ours refuses them, CesiumJS's rule, as the node reader must
	# (implicit-subtree.outside-refused, both sides).
	const B := "implicit-subtree.bitstream-ids"
	var bv := Tiles3DSubtree.parse(_file(LEVELS, _tiles_of(LEVELS, BV_AVAILABLE), _tiles_of(LEVELS, BV_AVAILABLE), _children_of(LEVELS, BV_CHILDREN)), LEVELS)
	_expect_ids(B, bv, BV_AVAILABLE, BV_UNAVAILABLE, BV_CHILDREN, BV_NO_CHILDREN, false)
	_expect_ids(B, Tiles3DSubtree.parse(_file(LEVELS, _tiles_of(LEVELS, P_AVAILABLE), _tiles_of(LEVELS, P_AVAILABLE), _children_of(LEVELS, P_CHILDREN)), LEVELS), P_AVAILABLE, P_UNAVAILABLE, P_CHILDREN, P_NO_CHILDREN, false)
	run.done(B)

	# :344: tiles and content constant 1, child subtrees a bitstream.
	const M := "implicit-subtree.mixed-constant-bitstream"
	_expect_ids(M, Tiles3DSubtree.parse(_file(LEVELS, 1, 1, _children_of(LEVELS, P_CHILDREN)), LEVELS), P_AVAILABLE, P_UNAVAILABLE, P_CHILDREN, P_NO_CHILDREN, true)
	run.done(M)

	# :393 and TestSubtreeFileReader.cpp:319: constants only (no buffer, a
	# binary chunk of 0 bytes): read; every tile available, no child subtree.
	const K := "implicit-subtree.constants-only"
	var only := _file(LEVELS, 1, 1, 0)
	_expect_ids(K, Tiles3DSubtree.parse(only, LEVELS), P_AVAILABLE, P_UNAVAILABLE, P_CHILDREN, P_NO_CHILDREN, true, false)
	_check(Tiles3DSubtree.parse(only, LEVELS).child_subtrees().is_empty(), K, "a child subtree listed")
	run.done(K)

	# :514: each refused (cesium-native's JSON subtree, here the binary file's JSON chunk).
	const I := "implicit-subtree.ill-formed-refused"
	var good := _file(LEVELS, _tiles_of(LEVELS, P_AVAILABLE), _tiles_of(LEVELS, P_AVAILABLE), _children_of(LEVELS, P_CHILDREN))
	_refused(I, Fixture.subtree_edited(good, func(j: Dictionary) -> void: j.erase("tileAvailability")), LEVELS, "tileAvailability", "no tileAvailability")
	_refused(I, Fixture.subtree_edited(good, func(j: Dictionary) -> void: j.erase("childSubtreeAvailability")), LEVELS, "childSubtreeAvailability", "no childSubtreeAvailability")
	_refused(I, Fixture.subtree_edited(good, func(j: Dictionary) -> void: j.erase("buffers")), LEVELS, "buffer", "no buffers")
	_refused(I, Fixture.subtree_edited(good, func(j: Dictionary) -> void: (j.buffers[0] as Dictionary).erase("byteLength")), LEVELS, "byteLength", "a buffer without byteLength")
	_refused(I, Fixture.subtree_edited(good, func(j: Dictionary) -> void: j.buffers[0].uri = 12), LEVELS, "buffer", "a buffer uri 12")
	_refused(I, Fixture.subtree_edited(good, func(j: Dictionary) -> void: j.erase("bufferViews")), LEVELS, "bitstream", "no bufferViews")
	run.done(I)

	# TestAvailability.cpp:307, :366, :397: 3 levels, tiles constant 1,
	# content FF 0F 3F 00 00 00 00 00 (21 bits in an 8-byte view, longer
	# than ceil(21 / 8) = 3: cesium-native reads it; bits 12..15 unset:
	# (2,3,1), (2,0,2), (2,1,2), (2,0,3)), child subtrees FF FF FF FF FF 0F
	# FF FF (bits 44..47 unset: (3,2,6), (3,3,6), (3,2,7), (3,3,7)).
	const Q := "implicit-subtree.quadtree-availability"
	var q_file := _file(3, 1, _bits_of_bytes([0xff, 0x0f, 0x3f], 21), _bits_of_bytes([0xff, 0xff, 0xff, 0xff, 0xff, 0x0f, 0xff, 0xff], 64))
	var q := Tiles3DSubtree.parse(Fixture.subtree_edited(q_file, func(j: Dictionary) -> void: j.bufferViews[0].byteLength = 8), 3)
	_check(q.error == "", Q, "refused: %s" % q.error)
	var no_content := {Vector2i(3, 1): true, Vector2i(0, 2): true, Vector2i(1, 2): true, Vector2i(0, 3): true}
	for d in 3:
		for y in 1 << d:
			for x in 1 << d:
				_check(q.tile(d, x, y), Q, "tile (%d, %d, %d) not available" % [d, x, y])
				_check(q.content(d, x, y) != (d == 2 and no_content.has(Vector2i(x, y))), Q, "content (%d, %d, %d): %s" % [d, x, y, q.content(d, x, y)])
	var no_sub := {Vector2i(2, 6): true, Vector2i(3, 6): true, Vector2i(2, 7): true, Vector2i(3, 7): true}
	for y in 8:
		for x in 8:
			_check(q.child_subtree(x, y) != no_sub.has(Vector2i(x, y)), Q, "child subtree (3, %d, %d): %s" % [x, y, q.child_subtree(x, y)])
	_check(q.child_subtrees().size() == 60, Q, "%d child subtrees listed, not 60" % q.child_subtrees().size())
	run.done(Q)

	# TestSubtreeFileReader.cpp:257, :335, :353, :374: no bytes; 11 bytes;
	# jsonByteLength or binaryByteLength 1000, past the file. (No Cesium test
	# refuses another magic or version: none asked.)
	const H := "implicit-subtree.header-refused"
	var ok := _file(2, 1, 1, 0)
	_refused(H, PackedByteArray(), 2, "subtree", "no bytes")
	_refused(H, "subt0123456".to_utf8_buffer(), 2, "subtree", "11 bytes")
	var long_json := ok.duplicate()
	long_json.encode_u64(8, 1000)
	_refused(H, long_json, 2, "past the file", "jsonByteLength 1000")
	var long_bin := ok.duplicate()
	long_bin.encode_u64(16, 1000)
	_refused(H, long_bin, 2, "past the file", "binaryByteLength 1000")
	run.done(H)

	# :271: a JSON chunk that is not JSON.
	const J := "implicit-subtree.not-json-refused"
	_refused(J, Fixture.subtree_join("not JSON".to_utf8_buffer(), PackedByteArray()), 2, "JSON", "a JSON chunk \"not JSON\"")
	run.done(J)

	# :288: cesium-native's own two-level file (one buffer of 2 bytes, 07
	# 07: content's view at byte 0, the tiles' at byte 1; no availableCount;
	# child subtrees 0) reads: (0,0,0), (1,0,0), (1,1,0) available with
	# content, (1,0,1) and (1,1,1) not. A deliberate difference: ours refuses
	# a view off a multiple of 8 bytes and a bitstream without
	# availableCount, each by name (docs/TILES3D_FORMAT.md, Refused input:
	# Subtrees); with
	# its views at bytes 0 and 8 and its counts, the same bits read as Cesium
	# reads them.
	const X := "implicit-subtree.exact-bytes.game"
	_refused(X, _native_file(1, null), 2, "multiple of 8", "cesium-native's file, the tiles' view at byte 1")
	_refused(X, _native_file(8, null), 2, "availableCount", "its views at bytes 0 and 8, no availableCount")
	var at8 := Tiles3DSubtree.parse(_native_file(8, 3), 2)
	_check(at8.error == "", X, "its views at bytes 0 and 8, availableCount 3: refused: %s" % at8.error)
	for t: Array in [[0, 0, 0, true], [1, 0, 0, true], [1, 1, 0, true], [1, 0, 1, false], [1, 1, 1, false]]:
		_check(at8.tile(t[0], t[1], t[2]) == t[3] and at8.content(t[0], t[1], t[2]) == t[3], X, "tile %s: %s, content %s" % [t.slice(0, 3), at8.tile(t[0], t[1], t[2]), at8.content(t[0], t[1], t[2])])
	_check(at8.child_subtrees().is_empty(), X, "child subtrees %s, not none" % [at8.child_subtrees()])
	run.done(X)


## cesium-native's two-level file (TestSubtreeFileReader.cpp:288): one
## buffer, 07 at byte 0 (content's view) and at byte `tiles_at` (the
## tiles' view), 1 byte each; child subtrees constant 0; availableCount
## `count` on both bitstreams (null: none, as cesium-native's).
static func _native_file(tiles_at: int, count: Variant) -> PackedByteArray:
	var body := PackedByteArray()
	body.resize(tiles_at + 1)
	body[0] = 0x07
	body[tiles_at] = 0x07
	var tiles := {"bitstream": 1}
	var content := {"bitstream": 0}
	if count != null:
		tiles.availableCount = count
		content.availableCount = count
	var json := {"buffers": [{"byteLength": body.size()}],
		"bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": 1}, {"buffer": 0, "byteOffset": tiles_at, "byteLength": 1}],
		"tileAvailability": tiles, "contentAvailability": [content], "childSubtreeAvailability": {"constant": 0}}
	return Fixture.subtree_join(JSON.stringify(json).to_utf8_buffer(), body)


## ImplicitAvailabilityBitstreamSpec.js: :11 (17 bits in 2 bytes, a byte
## short, refused), :32 (FA 01: F T F T T T T T T, least significant
## first). A longer view no Cesium test refuses: cesium-native reads one
## (implicit-subtree.quadtree-availability).
func _lengths() -> void:
	const L := "implicit-subtree.bitstream-length"
	# Three levels: 21 tile bits need 3 bytes; 2 is a byte short.
	var good := _file(3, _bits(21, [0, 1]), _bits(21, [0]), 0)
	_check(Tiles3DSubtree.parse(good, 3).error == "", L, "the good file refused: %s" % Tiles3DSubtree.parse(good, 3).error)
	_refused(L, Fixture.subtree_edited(good, func(j: Dictionary) -> void: j.bufferViews[0].byteLength = 2), 3, "bytes for 21 bits", "21 tile bits in 2 bytes")
	run.done(L)

	# :32: FA 01 are the bits F T F T T T T T T, least significant first:
	# the 16 child bits of a two-level subtree, and FA its 5 tile bits. The
	# tiles' byte is FA whole: its bits 5 to 7, past the 5 tile bits, are set
	# and are no tiles (availableCount 3, the tile bits set).
	const O := "implicit-subtree.bit-order"
	var child := _bits_of_bytes([0xfa, 0x01], 16)
	var fa := _file(2, _bits_of_bytes([0xfa], 5), 0, child)
	fa[24 + fa.decode_u64(8)] = 0xfa  # the tiles' view, first in the body
	var s := Tiles3DSubtree.parse(fa, 2)
	var want := [false, true, false, true, true, true, true, true, true, false, false, false, false, false, false, false]
	for j in 16:
		var xy := Tiles3DSubtree.demorton(j)
		_check(s.child_subtree(xy.x, xy.y) == want[j], O, "child bit %d %s: %s" % [j, xy, s.child_subtree(xy.x, xy.y)])
	_check([s.tile(0, 0, 0), s.tile(1, 0, 0), s.tile(1, 1, 0), s.tile(1, 0, 1), s.tile(1, 1, 1)] == want.slice(0, 5), O, "tile bits of FA read wrong (%s)" % s.error)
	_check(s.available() == [[1, 0, 0, false], [1, 0, 1, false], [1, 1, 1, false]], O, "available tiles of FA %s, not its tile bits 1, 3, 4" % [s.available()])
	run.done(O)

	# :62 (availableCount 3, its bits 0x07, stored as given) is not
	# translated: with a count its bits agree with, storing and counting
	# answer alike, and no Cesium test gives a count unlike the bits.

	# :71: a bitstream without availableCount (10 bits, FF 02: 9 set) is
	# counted from its bits, 9. A deliberate difference: ours refuses a
	# bitstream without availableCount, naming it (docs/TILES3D_FORMAT.md,
	# Subtrees: each bitstream "with `availableCount`"). Here FF 02 are the
	# 16 child bits of a two-level subtree.
	const A := "implicit-subtree.available-count"
	var counted := _file(2, 1, 1, _bits_of_bytes([0xff, 0x02], 16))
	_check(Tiles3DSubtree.parse(counted, 2).child_subtrees().size() == 9, A, "FF 02 with its availableCount: %d child subtrees, not 9" % Tiles3DSubtree.parse(counted, 2).child_subtrees().size())
	_refused(A, Fixture.subtree_edited(counted, func(j: Dictionary) -> void: j.childSubtreeAvailability.erase("availableCount")), 2, "availableCount", "child subtrees FF 02 (9 bits set) without availableCount")
	run.done(A)


## A contract test (writer conformance), not a translation: every subtree
## file the build's writer wrote (the edge worlds) reads back whole in the
## game's reader, no refusal. TestSubtreeWriter.cpp:456 (cesium-native's
## subtree writer round trip) is not translated: it tests Cesium's JSON
## writer, which we do not have.
func _round_trip() -> void:
	const S := "implicit-subtree.writer-round-trip"
	var files := []
	var dirs := [worlds]
	while not dirs.is_empty():
		var d: String = dirs.pop_back()
		for sub in DirAccess.get_directories_at(d):
			dirs.append(d.path_join(sub))
		for f in DirAccess.get_files_at(d):
			if f.ends_with(".subtree"):
				files.append(d.path_join(f))
	_check(files.size() >= 6 * 6, S, "%d subtree files in the edge worlds" % files.size())
	for f: String in files:
		var s := Tiles3DSubtree.parse(FileAccess.get_file_as_bytes(f), 7)
		_check(s.error == "" and s.tile(0, 0, 0) and not s.available().is_empty(), S, "%s: %s" % [f.get_file(), s.error])
	run.done(S)


## ImplicitAvailabilityBitstreamSpec.js:48 (getBit(10) of 10 bits throws)
## and MortonOrderSpec.js:13 (x or y -1 or 65536 throws): in a five-level
## subtree (341 tile bits, 1024 child bits), tile bit 341 (level 5, the
## first past the end), child bit 1024 (x 32) and child subtrees at x or y
## -1 and 65536, and TestSubtreeAvailability.cpp:122's illegal ids (0, 1,
## 1), (2, 12, 1) and (12, 16, 14) (x past level 0's or 2's last tile, a
## level below the subtree) are each refused (a pushed error), never
## answered. cesium-native answers false for those ids (:122, and :92 for a
## level below the subtree); ours follows CesiumJS, as the node reader
## must (implicit-subtree.outside-refused) and as
## subtree.tile-outside-refused asks. Left out: getBit(-1), no coordinates
## of ours give bit -1.
func _outside() -> void:
	const S := "implicit-subtree.outside-refused"
	var s := Tiles3DSubtree.parse(_file(LEVELS, _tiles_of(LEVELS, BV_AVAILABLE), _tiles_of(LEVELS, BV_AVAILABLE), _children_of(LEVELS, BV_CHILDREN)), LEVELS)
	run.expect_errors(true)
	var answers := [s.tile(5, 0, 0), s.child_subtree(32, 0), s.child_subtree(-1, 0), s.child_subtree(0, -1), s.child_subtree(65536, 0), s.child_subtree(0, 65536),
		s.tile(0, 1, 1), s.tile(2, 12, 1), s.tile(12, 16, 14)]
	var logged := run.expect_errors(false)
	_check(logged.size() == 9, S, "%d refusals for 9 questions outside the subtree (answers %s; errors %s)" % [logged.size(), answers, logged])
	run.done(S)


## The world in `dir` read as the game reads it (its tileset `file`):
## {source} or {error}.
func _read(dir: String, file := "tileset.json") -> Dictionary:
	var files := Tiles3DFiles.new("", false)
	root.add_child(files)
	var out: Dictionary = await Fixture.read_all(files, "real", dir.path_join(file))
	files.queue_free()
	return out


## A made-up world of `cells` written into scratch, its tileset.json edited
## by `edit` (optional); `sea` tile ids available without content.
func _world(name: String, cells: Array, edit := Callable(), sea := []) -> String:
	var dir := scratch.path_join("implicit-" + name)
	if not DirAccess.dir_exists_absolute(dir):
		var c: Vector2i = cells[0]
		Fixture.write_world(dir, cells, {"starts_lat": [(c.y + 0.5) * EarthFrame.CELL_DEG - 90.0], "starts_lon": [(c.x + 0.5) * EarthFrame.CELL_DEG - 180.0], "starts_name": ["made-up"]}, [], sea)
		if edit.is_valid():
			var data: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(dir.path_join("tileset.json")))
			edit.call(data)
			var f := FileAccess.open(dir.path_join("tileset.json"), FileAccess.WRITE)
			f.store_string(JSON.stringify(data, "  "))
			f.close()
	return dir


## implicit-loader.tileset-parse, ImplicitTilesetSpec.js:175
## (implicit-loader.sphere-refused), ImplicitSubdivisionSchemeSpec.js:18
## (implicit-loader.scheme-refused).
func _tileset() -> void:
	const P := "implicit-loader.tileset-parse"
	# TestImplicitTilingUtilities.cpp:97: cesium-native's
	# "tiles/{level}/{x}/{y}" for (11,2,3) is tiles/11/2/3. Then our own
	# root (docs/TILES3D_FORMAT.md), checked as the contract gives it: two roots,
	# their templates under the tileset's folder; a tile's file is its root's
	# template filled with its implicit coordinates (the east root's x less
	# 2^L); a cell's geometric error the root's over 2^16.
	# ImplicitTilesetSpec.js:72's root (subtreeLevels 3, availableLevels 5)
	# is refused: tileset.implicit-levels-refused (cesium_tileset_test).
	_check(TreeSource._fill("tiles/{level}/{x}/{y}", 11, 2, 3) == "tiles/11/2/3", P, "template filled as %s" % TreeSource._fill("tiles/{level}/{x}/{y}", 11, 2, 3))
	var dir := _world("parse", [Vector2i(COLS / 2 - 1, ROW), Vector2i(COLS / 2, ROW)])
	var r := await _read(dir)
	if r.has("error"):
		_check(false, P, "refused: %s" % r.error)
	else:
		var src: Fixture.Audit = r.source
		_check(src.roots.size() == 2 and src.roots[0].content == "w/t/{level}/{x}/{y}.glb" and src.roots[1].subtrees == "e/s/{level}/{x}/{y}.subtree", P, "roots %s" % [src.roots])
		var west := src.tile(2, COLS / 2 - 1, ROW)
		var east := src.tile(2, COLS / 2, ROW)
		_check(west.get("file", "") == dir.path_join("w/t/16/%d/%d.glb" % [COLS / 2 - 1, ROW]), P, "west cell's file %s" % west.get("file"))
		_check(east.get("file", "") == dir.path_join("e/t/16/0/%d.glb" % ROW), P, "east cell's file %s (implicit x 0)" % east.get("file"))
		_check(FileAccess.file_exists(west.get("file", "")) and FileAccess.file_exists(east.get("file", "")), P, "the files are not there")
		_check(absf(float(west.get("error", 0.0)) - 26214.4 / float(1 << 16)) < 1e-9, P, "the cell's geometric error %s, not the root's over 2^16" % west.get("error"))
	run.done(P)

	# :175: an implicit root whose bounding volume is a sphere (no region,
	# box or other) is refused. (Cesium reads a sphere beside a region: the
	# region is used; not asked here.)
	const B := "implicit-loader.sphere-refused"
	var only_sphere := await _read(_world("sphere-only", [Vector2i(COLS / 2, ROW)], func(d: Dictionary) -> void: d.root.children[1].boundingVolume = {"sphere": [0, 0, 0, 6378137]}))
	_check(only_sphere.has("error"), B, "a root with only a bounding sphere read, not refused")
	run.done(B)

	# ImplicitSubdivisionSchemeSpec.js:18: "BINARY_TREE" refused; ours by
	# name, naming QUADTREE. (OCTREE, which Cesium reads, is not asked here:
	# octrees have no plan, docs/CESIUM_TESTS.md lists their tests.)
	const K := "implicit-loader.scheme-refused"
	for scheme: String in ["BINARY_TREE"]:
		var bad := await _read(_world("scheme-" + scheme, [Vector2i(COLS / 2, ROW)], func(d: Dictionary) -> void: d.root.children[1].implicitTiling.subdivisionScheme = scheme))
		_check(bad.has("error") and str(bad.get("error")).contains("QUADTREE"), K, "%s: %s" % [scheme, bad.get("error", "read, not refused")])
	run.done(K)


## TestImplicitQuadtreeLoader.cpp:98: a tile available without content is
## resolved at once, empty, with no request. Ours, TreeSource driven by
## hand on a one-cell world: the cell's ancestors at grid levels 0 to 13 are
## available without content in the subtrees; the reader asks for the four
## subtree files only (each root's level 0, the level-7 and level-14 ones
## the child bits name) and holds no tile for those 14 levels: the tiles it
## holds are the 23 with content (the cell's T4, T3, the cell, its 4
## quarters and 16 sixteenths, game levels 4 to 0), each with its file, and
## under the T4 tile() and children() name those and no other.
func _not_fetched() -> void:
	const S := "implicit-loader.content-unavailable-not-fetched"
	var cell := Vector2i(1, ROW)  # just east of 180°, the west root's first columns
	var dir := _world("one-cell", [cell])
	var data: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(dir.path_join("tileset.json")))
	var src := Fixture.Audit.new()
	var problem := src.read(data, dir)
	var asked := []
	var guard := 0
	while problem == "" and not src.more_files().is_empty() and guard < 20:
		guard += 1
		for p: String in src.more_files():
			asked.append(p.trim_prefix(dir + "/"))
			problem = src.add_file(p, FileAccess.get_file_as_bytes(p))
			if problem != "":
				break
	_check(problem == "", S, "refused: %s" % problem.replace(dir, "<world>"))
	asked.sort()
	var want := ["e/s/0/0/0.subtree", "w/s/0/0/0.subtree", "w/s/14/0/%d.subtree" % (ROW >> 2), "w/s/7/0/%d.subtree" % (ROW >> 9)]
	want.sort()
	_check(asked == want, S, "asked for %s, not the four subtree files %s" % [asked, want])
	var top := Tiles3DSubtree.parse(FileAccess.get_file_as_bytes(dir.path_join("w/s/0/0/0.subtree")), 7)
	var mid := Tiles3DSubtree.parse(FileAccess.get_file_as_bytes(dir.path_join("w/s/7/0/%d.subtree" % (ROW >> 9))), 7)
	for gl: int in 14:
		var x := cell.x >> (16 - gl)
		var y := cell.y >> (16 - gl)
		var s: Tiles3DSubtree = top if gl < 7 else mid
		var d := gl % 7
		var rx := x - ((x >> d) << d)
		var ry := y - ((y >> d) << d)
		_check(s.tile(d, rx, ry) and not s.content(d, rx, ry), S, "%d/%d/%d is not available without content" % [gl, x, y])
	_check(src._tiles.size() == 23, S, "%d tiles held, not the cell's 23 with content" % src._tiles.size())
	var t4 := Vector2i(cell.x >> 2, cell.y >> 2)
	for level in range(4, -1, -1):
		var n := 1 << (4 - level)
		for j in n:
			for i in n:
				var at := Vector2i((t4.x << (4 - level)) + i, (t4.y << (4 - level)) + j)
				var t := src.tile(level, at.x, at.y)
				if _of_cell(cell, level, at):
					var file := dir.path_join("w/t/%d/%d/%d.glb" % [18 - level, at.x, at.y])
					_check(t.get("file", "") == file and FileAccess.file_exists(file), S, "level %d (%d, %d): file %s, not %s" % [level, at.x, at.y, str(t.get("file", "")).replace(dir, "<world>"), file.replace(dir, "<world>")])
				else:
					_check(t.is_empty(), S, "level %d (%d, %d), not built, has a file: %s" % [level, at.x, at.y, t])
				var kids := []
				for dj in (2 if level > 0 else 0):
					for di in 2:
						if _of_cell(cell, level - 1, Vector2i(2 * at.x + di, 2 * at.y + dj)):
							kids.append([level - 1, 2 * at.x + di, 2 * at.y + dj])
				_check(src.children(level, at.x, at.y) == kids, S, "level %d (%d, %d): children %s, not %s" % [level, at.x, at.y, src.children(level, at.x, at.y), kids])
	run.done(S)


## Whether the tile at game `level` and grid (x, y) of that level is the
## built `cell` (grid level 16), one of its parts, or one of its parents.
static func _of_cell(cell: Vector2i, level: int, at: Vector2i) -> bool:
	# Game level L is grid level 18 - L; the cell is grid level 16 (game
	# level 2): above it a parent (the cell shifted down), below a part.
	var shift := level - 2
	if shift >= 0:
		return at == Vector2i(cell.x >> shift, cell.y >> shift)
	return Vector2i(at.x >> -shift, at.y >> -shift) == cell


## Implicit3DTileContentSpec.js:323 (a subtree whose root is a deeper tile,
## level 2 (2, 1): its root tile and that tile's first child at their
## coordinates, geometricError the root's over 4 and 8) and :734 (every
## tile's geometricError the root's halved at each level). Ours: the
## one-cell world of implicit-loader.content-unavailable-not-fetched, read
## as the game reads it. The level-14 subtree's root is the cell's T4 (grid
## 14/0/10000): TreeSource gives it its file there and the root's error over
## 2^14; its first child (Cesium's getChildCoordinates(0), the south-west
## one) is the first TreeSource lists, the T3 at 15/0/20000, error over 2^15;
## walking TreeSource's children from the T4 reaches the cell's 23 tiles,
## each with its file and the root's error over 2^(its grid level). Left
## out: :323's boxes (TreeSource keeps no volume: a tile's rectangle is its
## address) and refine passed down (TreeSource reads REPLACE only,
## tileset.refine-refused in cesium_tileset_test.gd).
func _deeper_subtrees() -> void:
	const S := "implicit-loader.deeper-subtrees"
	var cell := Vector2i(1, ROW)
	var dir := _world("one-cell", [cell])
	var r := await _read(dir)
	if r.has("error"):
		_check(false, S, "refused: %s" % str(r.error).replace(dir, "<world>"))
		run.done(S)
		return
	var src: Fixture.Audit = r.source
	var t4 := Vector2i(cell.x >> 2, cell.y >> 2)
	var first: Array = src.children(4, t4.x, t4.y)
	_check(not first.is_empty() and first[0] == [3, 2 * t4.x, 2 * t4.y], S, "the subtree root's children %s: the first not its child 0, [3, %d, %d]" % [first, 2 * t4.x, 2 * t4.y])
	var todo := [[4, t4.x, t4.y]]
	var seen := 0
	while not todo.is_empty() and seen < 100:
		var at: Array = todo.pop_front()
		seen += 1
		var t := src.tile(at[0], at[1], at[2])
		var gl := 18 - int(at[0])
		var file := dir.path_join("w/t/%d/%d/%d.glb" % [gl, at[1], at[2]])
		var want := 26214.4 / float(1 << gl)
		_check(str(t.get("file", "")) == file, S, "%d/%d/%d: file %s, not %s" % [gl, at[1], at[2], str(t.get("file", "")).replace(dir, "<world>"), file.replace(dir, "<world>")])
		_check(absf(float(t.get("error", 0.0)) - want) <= 1e-12 * want, S, "%d/%d/%d: geometricError %s, not 26214.4 / 2^%d" % [gl, at[1], at[2], t.get("error"), gl])
		todo.append_array(src.children(at[0], at[1], at[2]))
	_check(seen == 23, S, "%d tiles reached from the subtree root by TreeSource's children, not the cell's 23" % seen)
	run.done(S)


## TestImplicitQuadtreeLoader.cpp:583: four children available, content on
## one: the three without content get empty content at once, the fourth
## waits for its file. Ours: a cell on the prime meridian (the east root's
## first column) and its three siblings under the same T3, available
## without content (grid level 16): the world must read, the cell with its
## file, the three with none. A known red (PHP-269): the game refuses a
## tile available without content at levels 14 to 18, a sea tile, until it
## draws the sea there (docs/TILES3D_FORMAT.md, Subtrees: "NOT YET BUILT").
func _children_without_content() -> void:
	const S := "implicit-loader.children-without-content"
	var cell := Vector2i(COLS / 2, ROW)
	var sea := []
	for c: Vector2i in [Vector2i(cell.x + 1, cell.y), Vector2i(cell.x, cell.y + 1), Vector2i(cell.x + 1, cell.y + 1)]:
		sea.append("16/%d/%d" % [c.x, c.y])
	var dir := _world("sea-siblings", [cell], Callable(), sea)
	var r := await _read(dir)
	if r.has("error"):
		_check(false, S, "refused: %s" % str(r.error).replace(dir, "<world>"))
		run.done(S)
		return
	var src: Fixture.Audit = r.source
	var file: Variant = src.tile(2, cell.x, cell.y).get("file", "")
	_check(file == dir.path_join("e/t/16/0/%d.glb" % cell.y) and FileAccess.file_exists(str(file)), S, "the cell's file %s" % file)
	for id: String in sea:
		var p := id.split("/")
		_check(src.tile(2, int(p[1]), int(p[2])).is_empty(), S, "%s, available without content, has a file: %s" % [id, src.tile(2, int(p[1]), int(p[2]))])
	run.done(S)


## TestImplicitQuadtreeLoader.cpp:134: content available, the tile's file
## at the template holds a model. Ours: the writer's world across the
## prime meridian (--worlds meridian): each cell's file, by the root's
## template, parses as a tile.
func _content_at_template() -> void:
	const S := "implicit-loader.content-at-template"
	var dir := worlds.path_join("meridian")
	var r := await _read(dir)
	if r.has("error"):
		_check(false, S, "refused: %s" % r.error)
		run.done(S)
		return
	var src: Fixture.Audit = r.source
	for c: Array in [[COLS / 2 - 1, "w/t/16/%d/%d.glb" % [COLS / 2 - 1, ROW]], [COLS / 2, "e/t/16/0/%d.glb" % ROW]]:
		var t := src.tile(2, c[0], ROW)
		_check(t.get("file", "") == dir.path_join(c[1]), S, "cell %d's file %s, not %s" % [c[0], t.get("file"), c[1]])
		var glb := Tiles3DGlb.parse(FileAccess.get_file_as_bytes(t.get("file", "")))
		_check(glb.error == "", S, "%s: %s" % [c[1], glb.error])
	run.done(S)


## TestImplicitQuadtreeLoader.cpp:187: 20 zero bytes as a tile: refused.
func _garbage() -> void:
	const S := "implicit-loader.garbage-content-refused"
	var zeros := PackedByteArray()
	zeros.resize(20)
	var glb := Tiles3DGlb.parse(zeros)
	_check(glb.error.contains("not a glTF 2 binary"), S, "20 zero bytes: %s" % (glb.error if glb.error != "" else "read, not refused"))
	run.done(S)


## TestSubtreeFileReader.cpp:75: a subtree that does not load (cesium-native:
## a failed request) fails the read, naming it. Ours: a world whose level-7
## subtree file is gone.
func _fetch_failure() -> void:
	const S := "implicit-loader.fetch-failure"
	var cell := Vector2i(COLS / 2 + 5, ROW)
	var dir := _world("absent-subtree", [cell])
	var gone := dir.path_join("e/s/7/%d/%d.subtree" % [(cell.x >> 9) - 128, cell.y >> 9])
	if FileAccess.file_exists(gone):
		DirAccess.remove_absolute(gone)
	run.expect_errors(true)
	var r := await _read(dir)
	run.expect_errors(false)
	var named := "e/s/7/%d/%d.subtree" % [(cell.x >> 9) - 128, cell.y >> 9]
	_check(r.has("error") and str(r.get("error")).contains(named) and (str(r.get("error")).contains("did not load") or str(r.get("error")).contains("missing")), S, "a missing subtree %s: %s" % [named, r.get("error", "read, not refused")])
	run.done(S)

