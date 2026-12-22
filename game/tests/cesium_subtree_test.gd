extends SceneTree
## Cesium's subtree-availability and Morton-order tests, translated to the
## game's subtree reader (Tiles3DSubtree): bitstreams, constants, a shared
## view, level offsets, the bit of a tile and of a child subtree, what the
## reader does with a tile outside the subtree, Morton encode and decode at
## the 16-bit ends. The subtree files are made from Cesium's own
## descriptions, as its test helper writes them (_file below). The build's
## reader has the same tests (tests/cesium-subtree.test.mjs).
##
##   Godot --headless --path game --script res://tests/cesium_subtree_test.gd
##
## Each section is one translated test, named as in
## docs/CESIUM_TESTS.md. Where Cesium refuses and ours does not yet, the
## section asks it and fails, a known red (declared in
## tools/godot-tests.mjs). Where ours refuses a form on purpose that Cesium
## reads, the section checks the refusal names it, and says so.
##
## Translated from CesiumJS 1.148 (https://github.com/CesiumGS/cesium,
## Copyright 2011-2026 CesiumJS Contributors, Apache License 2.0,
## http://www.apache.org/licenses/LICENSE-2.0): packages/engine/Specs/Scene/
## ImplicitSubtreeSpec.js, Scene/ImplicitTileCoordinatesSpec.js,
## Core/MortonOrderSpec.js, Specs/ImplicitTilingTester.js. Changes: our
## reader's API, 3D Tiles 1.1's contentAvailability array, internal buffers
## only; a view without byteOffset read as Cesium reads it; a subtree
## without contentAvailability or with two, with an external buffer, or in
## the legacy schema (`bufferView`), refused by name, on purpose (Cesium
## reads them); a tile outside the subtree refused as ImplicitSubtreeSpec.js:741
## refuses it; :367 and :670 (the same file in ours) one section. Subtree
## metadata (no plan) is not run here: docs/CESIUM_TESTS.md lists it.

const TestRun := preload("res://tests/support/test_run.gd")
const Fixture := preload("res://tests/support/tree_fixture.gd")
const SECTIONS := ["subtree.internal-buffer", "subtree.shared-bitstream", "subtree.quadtree-constants",
	"subtree.constant-only", "subtree.level-offset", "subtree.tile-index", "subtree.child-subtree-index", "subtree.tile-outside-refused",
	"subtree.view-without-byte-offset", "morton.encode", "morton.decode", "coords.tile-index", "coords.from-tile-index",
	"subtree.missing-content-availability", "subtree.unused-external-buffer.game", "subtree.legacy-buffer-view-refused"]
const INTERNAL := {"tile": "11010", "content": "11000", "child": "1111000010100000", "levels": 2}
const CONSTANT := {"tile": 1, "content": 1, "child": 0, "levels": 2}

var failures := PackedStringArray()
var run: TestRun


func _initialize() -> void:
	run = TestRun.start("cesium_subtree_test", SECTIONS, self, func() -> PackedStringArray: return failures, 60.0) as TestRun
	run.main(_body)


func _check(ok: bool, section: String, what: String) -> void:
	if not ok:
		failures.append("%s: %s" % [section, what])


static func _bit(d: Variant, i: int) -> bool:
	return d == 1 if not d is String else (d as String)[i] == "1"


## (d, x, y) of tile index i (ImplicitTileCoordinates.fromTileIndex).
static func _from_index(i: int) -> Vector3i:
	var d := 0
	while ((1 << (2 * (d + 1))) - 1) / 3 <= i:
		d += 1
	var xy := Tiles3DSubtree.demorton(i - ((1 << (2 * d)) - 1) / 3)
	return Vector3i(d, xy.x, xy.y)


## Cesium's expectTileAvailability, expectContentAvailability and
## expectChildSubtreeAvailability, by coordinates and by the list of
## available tiles the loader reads (available()).
func _expect(section: String, s: Tiles3DSubtree, desc: Dictionary) -> void:
	_check(s.error == "", section, "refused: %s" % s.error)
	var levels: int = desc.levels
	var listed := {}
	for e: Array in s.available():
		listed[Vector3i(e[0], e[1], e[2])] = e[3]
	for i in ((1 << (2 * levels)) - 1) / 3:
		var c := _from_index(i)
		_check(s.tile(c.x, c.y, c.z) == _bit(desc.tile, i), section, "tile %d %s: %s" % [i, c, s.tile(c.x, c.y, c.z)])
		_check(listed.has(c) == _bit(desc.tile, i), section, "tile %d %s in available(): %s" % [i, c, listed.has(c)])
		if desc.has("content"):
			_check(s.content(c.x, c.y, c.z) == _bit(desc.content, i), section, "content %d %s: %s" % [i, c, s.content(c.x, c.y, c.z)])
			if listed.has(c):
				_check(listed[c] == _bit(desc.content, i), section, "content %d %s in available(): %s" % [i, c, listed[c]])
	var children := {}
	for xy: Vector2i in s.child_subtrees():
		children[xy] = true
	for j in 1 << (2 * levels):
		var xy := Tiles3DSubtree.demorton(j)
		_check(s.child_subtree(xy.x, xy.y) == _bit(desc.child, j), section, "child subtree %d %s: %s" % [j, xy, s.child_subtree(xy.x, xy.y)])
		_check(children.has(xy) == _bit(desc.child, j), section, "child subtree %d %s in child_subtrees(): %s" % [j, xy, children.has(xy)])


## The file refused, naming `name` (case ignored); every question then
## answered false.
func _refused(section: String, s: Tiles3DSubtree, name: String, what: String) -> void:
	_check(s.error != "", section, "%s: read, not refused" % what)
	if s.error != "":
		_check(s.error.to_lower().contains(name.to_lower()), section, "%s: refused without naming %s: %s" % [what, name, s.error])
		_check(not s.tile(0, 0, 0) and s.available().is_empty() and s.child_subtrees().is_empty(), section, "%s: refused but still answers" % what)


func _body() -> void:
	# ImplicitSubtreeSpec.js:300: tiles 11010, content 11000, child subtrees 1111000010100000, one internal buffer.
	_expect("subtree.internal-buffer", Tiles3DSubtree.parse(Fixture.subtree_file(INTERNAL), 2), INTERNAL)
	run.done("subtree.internal-buffer")

	# :512: tile and content availability the same view. Left out: Cesium's
	# view is in an external buffer, fetched once (external buffers have no
	# plan); ours is in the internal one.
	var shared := {"tile": "11010", "content": "11010", "share_content": true, "child": "1111000010100000", "levels": 2}
	_expect("subtree.shared-bitstream", Tiles3DSubtree.parse(Fixture.subtree_file(shared), 2), shared)
	run.done("subtree.shared-bitstream")

	# :367, :670: constants only: every tile and content (1), no child
	# subtree (0), no buffer. (Cesium's :367 reads them from a JSON subtree,
	# :670 from a binary one; ours is the binary file for both.)
	_expect("subtree.quadtree-constants", Tiles3DSubtree.parse(Fixture.subtree_file(CONSTANT), 2), CONSTANT)
	run.done("subtree.quadtree-constants")

	# :1080 (octree there): three levels, tiles 1, content 0, child subtrees 0, no buffer.
	var only := {"tile": 1, "content": 0, "child": 0, "levels": 3}
	_expect("subtree.constant-only", Tiles3DSubtree.parse(Fixture.subtree_file(only), 3), only)
	run.done("subtree.constant-only")

	# :708 (octree: level 2 starts at 9): a quadtree's levels start at 0, 1, 5, 21.
	# Only the first bit of levels 0 to 2 set: a wrong offset reads another
	# level's bit. (Level 3 is outside the three-level subtree: not asked.)
	_check(Tiles3DSubtree.tile_index(0, 0, 0) == 0 and Tiles3DSubtree.tile_index(1, 0, 0) == 1 and Tiles3DSubtree.tile_index(2, 0, 0) == 5 and Tiles3DSubtree.tile_index(3, 0, 0) == 21, "subtree.level-offset", "level offsets %d %d %d %d" % [Tiles3DSubtree.tile_index(0, 0, 0), Tiles3DSubtree.tile_index(1, 0, 0), Tiles3DSubtree.tile_index(2, 0, 0), Tiles3DSubtree.tile_index(3, 0, 0)])
	var firsts := "110001" + "0".repeat(15)
	var lo := Tiles3DSubtree.parse(Fixture.subtree_file({"tile": firsts, "content": 0, "child": 0, "levels": 3}), 3)
	_check(lo.tile(1, 0, 0) and lo.tile(2, 0, 0) and not lo.tile(2, 1, 0) and not lo.tile(1, 1, 0), "subtree.level-offset", "the first bit of each level read wrong")
	run.done("subtree.level-offset")

	# :802: tiles 11000: (1, 0, 0) is bit 1, available with content; (1, 1, 1) bit 4, not.
	var idx := {"tile": "11000", "content": "11000", "child": "1000000000000000", "levels": 2}
	var s := Tiles3DSubtree.parse(Fixture.subtree_file(idx), 2)
	_check(Tiles3DSubtree.tile_index(1, 0, 0) == 1 and Tiles3DSubtree.tile_index(1, 1, 1) == 4, "subtree.tile-index", "indices %d, %d" % [Tiles3DSubtree.tile_index(1, 0, 0), Tiles3DSubtree.tile_index(1, 1, 1)])
	_check(s.tile(1, 0, 0) and s.content(1, 0, 0) and not s.tile(1, 1, 1) and not s.content(1, 1, 1), "subtree.tile-index", "bits read wrong")
	run.done("subtree.tile-index")

	# :937: child subtrees 1000…: (0, 0) is bit 0 (available), (1, 1) bit 3 (not).
	_check(s.child_subtree(0, 0) and not s.child_subtree(1, 1) and Tiles3DSubtree.morton(1, 1) == 3, "subtree.child-subtree-index", "child subtree bits read wrong")
	run.done("subtree.child-subtree-index")

	# :741: a two-level subtree rooted at level 2 (levels 2 and 3) throws
	# for a tile at level 0 (above its root) and at level 5 (below its
	# last). Ours takes levels relative to the subtree's root: -2 and 3. It
	# must refuse both (a pushed error naming it), never answer with another
	# tile's bit; each question's one refusal names its own tile.
	# (cesium-native answers false for such tiles: cesium_implicit_test's
	# implicit-subtree.bitstream-ids.) Not translated: :878, the child
	# subtree asked at a level other than the child subtrees':
	# child_subtree(x, y) takes no level.
	run.expect_errors(true)
	var outside := [s.tile(-2, 0, 0)]
	var each := [run.expect_errors(false)]
	run.expect_errors(true)
	outside.append(s.tile(3, 0, 0))
	each.append(run.expect_errors(false))
	var logged := Array(each[0]) + Array(each[1])
	if (each[0] as PackedStringArray).size() != 1 or (each[1] as PackedStringArray).size() != 1:
		_check(false, "subtree.tile-outside-refused", "%d refusals for 2 questions outside the subtree (answers %s; errors %s)" % [logged.size(), outside, logged])
	else:
		# Each question's own refusal names its tile, (d, x, y) as asked:
		# "d/x/y" or "(d, x, y)".
		for k in 2:
			var names: Array = [["-2/0/0", "(-2, 0, 0)"], ["3/0/0", "(3, 0, 0)"]][k]
			var named: bool = str(logged[k]).contains(names[0]) or str(logged[k]).contains(names[1])
			_check(named and not outside[k], "subtree.tile-outside-refused", "tile %s: refused \"%s\", answered %s: not a refusal naming that tile" % [names[0], logged[k], outside[k]])
	run.done("subtree.tile-outside-refused")

	# :3216: Cesium reads a view without byteOffset as offset 0: tiles 11111
	# in that view, content and child subtrees constant 0. Ours must read it
	# the same. (Cesium's subtree is glTF-encoded; ours binary.)
	var no_off_desc := {"tile": "11111", "content": 0, "child": 0, "levels": 2, "omit_offset": 0}
	_expect("subtree.view-without-byte-offset", Tiles3DSubtree.parse(Fixture.subtree_file(no_off_desc), 2), no_off_desc)
	run.done("subtree.view-without-byte-offset")

	# MortonOrderSpec.js:28, :67: encode2D and decode2D, at the 16-bit ends too.
	var pairs := [[0, 0, 0], [1, 0, 1], [0, 1, 2], [1, 1, 3], [2, 0, 4], [3, 0, 5], [2, 1, 6], [3, 1, 7], [7, 5, 55],
		[65535, 65535, 4294967295], [65535, 0, 1431655765], [0, 65535, 2863311530]]
	for p: Array in pairs:
		_check(Tiles3DSubtree.morton(p[0], p[1]) == p[2], "morton.encode", "encode2D(%d, %d) = %d, not %d" % [p[0], p[1], Tiles3DSubtree.morton(p[0], p[1]), p[2]])
		_check(Tiles3DSubtree.demorton(p[2]) == Vector2i(p[0], p[1]), "morton.decode", "decode2D(%d) = %s, not (%d, %d)" % [p[2], Tiles3DSubtree.demorton(p[2]), p[0], p[1]])
	run.done("morton.encode")
	run.done("morton.decode")

	# ImplicitTileCoordinatesSpec.js:763 and :784: tileIndex(4, 5, 11) = 85 + 155 = 240; fromTileIndex(63) = (3, 0, 7).
	_check(Tiles3DSubtree.tile_index(4, 5, 11) == 240, "coords.tile-index", "tileIndex(4, 5, 11) = %d" % Tiles3DSubtree.tile_index(4, 5, 11))
	run.done("coords.tile-index")
	var bits := "0".repeat(341)
	bits = bits.substr(0, 63) + "1" + bits.substr(64)
	var one := Tiles3DSubtree.parse(Fixture.subtree_file({"tile": bits, "content": 0, "child": 0, "levels": 5}), 5)
	_check(one.error == "" and one.available() == [[3, 0, 7, false]], "coords.from-tile-index", "bit 63 read as %s (error %s), not level 3 (0, 7)" % [one.available(), one.error])
	run.done("coords.from-tile-index")

	_other_forms()

	print("cesium_subtree_test: %d translated tests run" % SECTIONS.size())


## Forms Cesium reads that ours refuses on purpose, by name.
func _other_forms() -> void:
	# :633: Cesium reads a subtree without contentAvailability (tiles 11010,
	# child subtrees 1111000010100000) as content 0 everywhere. A deliberate
	# difference: ours refuses it, naming contentAvailability (the contract
	# has one in every subtree, docs/TILES3D_FORMAT.md, Subtrees).
	const C := "subtree.missing-content-availability"
	var no_content := {"tile": "11010", "child": "1111000010100000", "levels": 2}
	_refused(C, Tiles3DSubtree.parse(Fixture.subtree_file(no_content), 2), "contentAvailability", "tiles 11010, child subtrees 1111000010100000, no contentAvailability")
	# :1247 (and :1295, the legacy schema): a contentAvailability of two
	# entries read as two contents. Ours refuses it the same way. Left out:
	# the second entry as a bitstream in an external buffer.
	var two := {"tile": "11010", "content": "11000", "child": "1111000010100000", "levels": 2}
	var add_second := func(j: Dictionary) -> void: j.contentAvailability.append({"constant": 1})
	_refused(C, Tiles3DSubtree.parse(Fixture.subtree_edited(Fixture.subtree_file(two), add_second), 2), "contentAvailability", "a contentAvailability of two entries")
	run.done(C)

	# :591: availability in the internal buffer (tiles constant 1, content
	# 11000, child subtrees 1111000010100000) beside a second buffer,
	# external.bin, that only an unused view (6 bits, 101010) is in. Cesium
	# reads the availability as given without fetching external.bin. A
	# deliberate difference: ours refuses a subtree of more than one buffer
	# by name, "buffers is not a list of at most one" (docs/TILES3D_FORMAT.md,
	# Refused input). :325 and :555: the same bits in external.bin, the
	# subtree's one buffer, read after one fetch; ours refuses an external buffer by name,
	# "buffer 0 is not the internal buffer". The same file without
	# external.bin reads as given.
	const U := "subtree.unused-external-buffer.game"
	var unused := {"tile": 1, "content": "11000", "child": "1111000010100000", "levels": 2}
	var add_unused := func(j: Dictionary) -> void:
		j.buffers.append({"uri": "external.bin", "byteLength": 8})
		j.bufferViews.append({"buffer": 1, "byteOffset": 0, "byteLength": 1})
	_refused(U, Tiles3DSubtree.parse(Fixture.subtree_edited(Fixture.subtree_file(unused), add_unused), 2), "buffers is not a list of at most one", "an unused view (101010) in external.bin beside the internal buffer")
	var external := func(j: Dictionary) -> void: j.buffers[0].uri = "external.bin"
	_refused(U, Tiles3DSubtree.parse(Fixture.subtree_edited(Fixture.subtree_file(unused), external), 2), "buffer 0 is not the internal buffer", "the subtree's one buffer external.bin")
	_expect(U, Tiles3DSubtree.parse(Fixture.subtree_file(unused), 2), unused)
	run.done(U)

	# :437: the legacy schema, each bitstream named by `bufferView` (tiles
	# 11010, content 11000, child subtrees 1111000010100000), read with every
	# bit as given. A deliberate difference: ours refuses it, naming the
	# availability ("<name>: no constant and no bitstream view";
	# docs/TILES3D_FORMAT.md, Subtrees and Refused input). The same file with
	# `bitstream` reads as given (subtree.internal-buffer).
	const L := "subtree.legacy-buffer-view-refused"
	var legacy := func(j: Dictionary) -> void:
		var entries: Array = [j.tileAvailability, j.childSubtreeAvailability]
		entries.append_array(j.contentAvailability)
		for a: Dictionary in entries:
			if a.has("bitstream"):
				a.bufferView = a.bitstream
				a.erase("bitstream")
	_refused(L, Tiles3DSubtree.parse(Fixture.subtree_edited(Fixture.subtree_file(INTERNAL), legacy), 2), "no constant and no bitstream view", "availability named by bufferView, not bitstream")
	run.done(L)
