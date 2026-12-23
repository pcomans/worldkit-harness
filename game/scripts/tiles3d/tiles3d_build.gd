class_name Tiles3DBuild
extends RefCounted
## Builds one tile (Tiles3DGlb) into what the game draws and collides with,
## in small resumable units so the loader can spread a tile over frames
## under its budget (WorldLoader.BUILD_BUDGET_MS):
##
##   parse   the GLB's chunks and JSON (when given raw bytes), the tile's
##           structure checked (Tiles3DGlb; below)
##   decode  one meshopt view a unit (native decoder; every tile is
##           meshopt-compressed)
##   arrays  a primitive's positions and indices (bulk), colours, then its
##           normals in chunks of NORMAL_CHUNK vertices (the one loop left)
##   mesh    one ArrayMesh a mesh node, a surface a primitive, material by
##           name (the caller's), positions as their float32 bits (flags 0)
##   shape   level 0: the trimesh faces de-indexed in chunks of FACE_CHUNK
##           triangles, merged per body, layer, shape type and kind as today
##           (one ground shape, one water shape, one Pieces and one Decks a
##           tile), then each ConcavePolygonShape3D made
##   records level 0: one ConvexPolygonShape3D per convex collider node, its
##           points about their own middle (`origin`, whole metres; _convex)
##
## A tile that breaks the contract (docs/TILES3D_FORMAT.md) is refused: the
## build stops at the first problem with `error` set, and the caller places nothing. Besides what Tiles3DGlb
## checks while reading: every drawn primitive is triangles, indexed, with
## exactly POSITION, NORMAL, _FEATURE_ID_0 (and COLOR_0 exactly in the
## `piece` or glass material: pieces, decks and a building box with its own colour),
## all of one count, a material the caller knows (with the game's
## roughness and metallic for a material drawn without vertex colours: the
## game's table, game/materials.json); the tile names itself by the address
## asked for (asset.extras.tile); every decoded position within 2^24 base
## steps of its tile's corner; and, at level 0, the collision matches the meshes (every ground,
## water, pieces and decks mesh node carries its own shape, on the body and
## layer the contract gives it; convex hulls hang under a buildings or
## barrier mesh node and use its very POSITION accessor; drawn buildings and
## barriers have hulls); a tile that does not collide carries no collision.
## A unit that stops on a script error (malformed data the checks missed)
## fails the tile too.
##
## Nothing here touches the scene tree; TilesLoader (or a test) places the
## results. `times` holds the milliseconds spent per stage; `max_unit_ms` the
## longest unit.

const NORMAL_CHUNK := 2048
const FACE_CHUNK := 6000
const CONVEX_PER_UNIT := 24
## The collision each mesh node of a kind carries in a full level-0 tile:
## [shape, body, layer] (docs/TILES3D_FORMAT.md, Collision).
const TRIMESH_OF := {"ground": ["trimesh", "ground", "world"], "water": ["trimesh", "water", "water"],
	"pieces": ["trimesh_backface", "records", "world"], "decks": ["trimesh_backface", "records", "world"]}
## The kinds with skirts, which collide from a collision mesh of their own.
const SKIRTED := ["ground", "water"]
## The general opaque material drawn in vertex colours (COLOR_0), and the kinds that use it.
const VERTEX_COLOURED := "piece"
const COLOURED_KINDS := ["pieces", "decks", "buildings"]
const HULL_KINDS := ["buildings", "barriers_fence", "barriers_wall", "barriers_retaining_wall", "barriers_hedge", "barriers_guard_rail"]

## The tile's GLB (null until parsed when built from raw bytes).
var glb: Tiles3DGlb
## What went wrong ("" while fine); a failed build stops at once.
var error := ""
## Per mesh node in the scene: {kind, name, node, mesh: ArrayMesh, triangles}.
var meshes: Array = []
## Collision shapes (level 0 only): {body: "ground" | "water" | "records",
## layer: "world" | "water", type: "trimesh" | "trimesh_backface" | "convex",
## kind, name, shape: Shape3D, triangles, origin: Vector3 (the placed point
## its numbers are about in the tile's own frame, where the shape's node
## goes: a convex hull's middle, a trimesh's 0, the tile's corner)}.
var shapes: Array = []
## Milliseconds per stage.
var times := {"parse": 0.0, "decode": 0.0, "arrays": 0.0, "mesh": 0.0, "shape": 0.0, "records": 0.0}
var max_unit_ms := 0.0
## The stage of the longest unit, and of the last one run.
var max_unit_stage := ""
var last_stage := ""
var triangles := 0
var collision_triangles := 0
## Level 0: the ground's plan area, Vector2(unknown, all) m² (WorldLoader.ground_m2).
## The tile's lowest point (m): its mesh nodes' least quantization t_y (no
## position lies below a mesh's: y = t_y + s_y · q, q >= 0); NAN with no
## mesh (WorldLoader.floor_under: where a fall is measured from).
var low := NAN
var ground_m2 := Vector2.ZERO
var done := false

var _raw := PackedByteArray()
var _decoder: Callable
var _collide := false
var _material_of: Callable
## How far a tile's roughness factor may lie from a swatch's roughness map's
## mean (pipeline/lib/swatch-library.mjs ROUGHNESS_TOLERANCE).
const SWATCH_ROUGHNESS := 0.01
var _expect := {}
var _known_materials := {}
## The tile's _FEATURE_ID_0 words, by component type, for _check_feature_ids.
var _feature_words := {}
## Per render mesh node: its primitives' POSITION accessors (hulls use them).
var _positions_of_node := {}
var _units: Array = []
var _next := 0
## Per primitive: {node, kind, mesh_index, prim, material, positions, normals, indices, colors, words}.
var _prims: Array = []
var _positions := {}
var _groups := {}
## Where the tile goes (expect.placement; WorldSource.placement): per
## horizontal axis frame = float32(float32(sign · base steps + k) · m), the
## base steps decoded from the mesh node's quantization and the tile's side
## (`side`, base steps); heights in metres.
var _placement := {}
## Per mesh node its quantization as placed: {a (base steps a q, east-west
## and north-south), origin (Vector3: base steps of q 0 from the frame's
## origin, horizontally; t_y vertically), s_y, n}.
var _quant := {}
## Mirrored on one axis: the triangles' second and third corners swapped back.
var _flip := false
## Per mesh node the normals' factor per axis (the decode's and placement's
## inverse transpose: stored normals are in the quantized space).
var _normal_scale := {}
## The largest q (docs/TILES3D_FORMAT.md, Positions: 16 bits).
const Q_MAX := 65535.0
## How far a quantization's (2n + 1) may lie from a whole odd number, and
## its translation and the other axis from what that n gives (relative).
const QUANT_TOLERANCE := 1e-9


## A tile's width W and height H in metres (docs/TILES3D_FORMAT.md,
## Positions): its side, 180°/2^L, times the metres a degree east and north
## at its middle latitude (EarthFrame.metres_per_degree), float64; [] for an
## address that is not L/x/y.
static func tile_size_m(address: String) -> PackedFloat64Array:
	var p := address.split("/")
	if p.size() != 3 or not p[0].is_valid_int() or not p[2].is_valid_int():
		return PackedFloat64Array()
	var level := int(p[0])
	var y := int(p[2])
	var side := 180.0 / float(1 << level)
	var lat := func(k: int) -> float: return float(k) * 180.0 / float(1 << level) - 90.0
	var mid: float = (lat.call(y) + lat.call(y + 1)) / 2.0
	var m := EarthFrame.metres_per_degree(mid)
	return PackedFloat64Array([m[0] * side, m[1] * side])


## `bytes`: a GLB as fetched. `decoder`: Tiles3DGlb.native_decoder() (an
## invalid one is refused: every tile is meshopt-compressed). `collide`:
## build level 0's collision. `material_of`:
## (material name) -> Material, null for a name the game does not have.
## `expect`: `tile` (the address asked for, "L/x/y": the tile must name
## itself so); `placement` ({sign, unit, side, k, m}, Vector3 each but
## unit and side; required: a version-4 tile's positions are whole steps
## from its own corner): how the tile decodes, the one path for every tile
## (EarthLoader: k 0 and m 1, its own frame, base steps from its north-west
## corner, placed in the scene by its address: WorldLoader.tile_node,
## docs/TILES3D_LOADER.md, Moving origin); positions, normals, triangle
## windings, collision faces and hulls all follow from it.
func _init(bytes: PackedByteArray, decoder: Callable, collide: bool, material_of: Callable, expect := {}) -> void:
	_raw = bytes
	_decoder = decoder
	_collide = collide
	_material_of = material_of
	_expect = expect
	_placement = expect.get("placement", {})
	if not decoder.is_valid():
		error = "no meshopt decoder (the meshopt_decoder extension is not loaded): every tile is meshopt-compressed"
		done = true
		return
	if _placement.is_empty() or not expect.get("tile") is String:
		error = "no placement or address given: a version-4 tile is placed by its address (docs/TILES3D_FORMAT.md, Positions)"
		done = true
		return
	var sign: Vector3 = _placement.sign
	_flip = sign.x * sign.z < 0.0
	if float(_placement.get("side", 0.0)) <= 0.0:
		error = "the placement gives no tile side in base steps (a version-4 tile is decoded over its rectangle)"
		done = true
		return
	if expect.get("open_water") != null:
		_units = [["mesh", _open_water]]
	else:
		_units = [["parse", _parse]]


## Same quantized corners and placement as a baked sheet. Only the top
## collides. Each edge has a skirt facing both ways, just as in tileStage.
func _open_water() -> bool:
	var water: Dictionary = _expect.open_water
	var height := floorf(float(water.height) * 10000.0 + 0.5) / 10000.0
	low = height - float(water.skirt)
	var a := float(_placement.side) / Q_MAX
	_quant[0] = {"a": a, "s_y": (height - low) / Q_MAX, "origin": Vector3(0, low, 0)}
	var ring := [Vector3(0, 1, 1), Vector3.ONE, Vector3(1, 1, 0), Vector3.UP]
	var vertices := PackedVector3Array([ring[0], ring[2], ring[1], ring[0], ring[3], ring[2]])
	for i in 4:
		var p: Vector3 = ring[i]
		var q: Vector3 = ring[(i + 1) % 4]
		var u := p + Vector3.DOWN
		var v := q + Vector3.DOWN
		vertices.append_array(PackedVector3Array([p, v, q, p, u, v, p, q, v, p, v, u]))
	var positions := _place(Transform3D(Basis.from_scale(Vector3.ONE * Q_MAX), Vector3.ZERO) * vertices, 0)
	if positions.is_empty():
		return false
	var normals := PackedVector3Array()
	for i in range(0, positions.size(), 3):
		var normal := (vertices[i + 2] - vertices[i]).cross(vertices[i + 1] - vertices[i]).normalized()
		normals.append_array(PackedVector3Array([normal, normal, normal]))
	var part := {"material": "water", "positions": positions, "normals": normals, "indices": PackedInt32Array(range(positions.size()))}
	if not _mesh({"kind": "water", "name": "water_0", "node": 0}, [part]):
		return false
	if _collide:
		return _trimesh({"kind": "water", "body": "water", "layer": "water", "type": "trimesh", "faces": positions.slice(0, 6)})
	return true


## Runs units until `slice_ms` has passed (at least one). True when the tile is
## built (or failed: `error`).
func step(slice_ms := 0.0) -> bool:
	var t0 := Time.get_ticks_usec()
	while not done:
		var u0 := Time.get_ticks_usec()
		var unit: Array = _units[_next]
		_next += 1
		# Every unit returns true; a unit stopped by a script error returns
		# its type's default (false), or null, instead.
		var result: Variant = (unit[1] as Callable).call()
		var finished: bool = result is bool and result
		var ms := (Time.get_ticks_usec() - u0) / 1000.0
		times[unit[0]] += ms
		last_stage = unit[0]
		if ms > max_unit_ms:
			max_unit_ms = ms
			max_unit_stage = unit[0]
		if error == "" and glb != null and glb.error != "":
			error = glb.error
		if error == "" and not finished:
			error = "the %s step stopped on a script error (malformed data)" % unit[0]
		if error != "" or _next >= _units.size():
			done = true
			_units = []
			if error != "":
				meshes = []
				shapes = []
			break
		if (Time.get_ticks_usec() - t0) / 1000.0 >= slice_ms:
			break
	return done


## Builds the whole tile at once (tests, tools).
func run() -> Tiles3DBuild:
	while not step(1e9):
		pass
	return self


func _fail(why: String) -> bool:
	if error == "":
		error = why
	return true


func _parse() -> bool:
	glb = Tiles3DGlb.parse(_raw)
	_raw = PackedByteArray()
	if glb.error != "":
		return true
	if glb.tile_address != str(_expect.tile):
		return _fail("the tile names itself %s (asset.extras.tile), the address asked for is %s" % [glb.tile_address, _expect.tile])
	# Tiles3DGlb has checked the structure and every value's type; what
	# follows are the contract's rules on top of it.
	_quantization()
	if error != "":
		return true
	for i in glb.pending_views():
		_units.append(["decode", _decode.bind(i)])
	var by_node := {}
	for m: Dictionary in glb.mesh_nodes():
		by_node[m.node] = m
		var first := _prims.size()
		for prim: Dictionary in glb.json.meshes[m.mesh].primitives:
			var problem := _check_prim(prim, m)
			if problem != "":
				return _fail("node %d (%s): %s" % [m.node, m.kind, problem])
			var p := {"node": m.node, "kind": m.kind, "prim": prim, "material": glb.material_name(prim)}
			_prims.append(p)
			_positions_of_node.get_or_add(m.node, {})[int(prim.attributes.POSITION)] = true
			_units.append(["arrays", _arrays.bind(p)])
			var n := glb.accessor_count(int(prim.attributes.POSITION))
			for from in range(0, n, NORMAL_CHUNK):
				_units.append(["arrays", _normals.bind(p, from, mini(from + NORMAL_CHUNK, n))])
		_units.append(["mesh", _mesh.bind(m, _prims.slice(first))])
	_units.append(["arrays", _check_feature_ids])
	if _collide:
		return _plan_collision(by_node)
	for n: Dictionary in glb.json.nodes:
		if n.has("extras") and n.extras.has("collision"):
			return _fail("collision data in a tile that does not collide")
	return true


## A drawn primitive (its types checked by Tiles3DGlb) as the contract has
## it, else the problem: exactly POSITION, NORMAL and _FEATURE_ID_0, and
## COLOR_0 exactly for piece and the two glass materials
## (docs/TILES3D_FORMAT.md, Materials); a material the game has; one
## feature id set on attribute 0 and table 0 naming at most the table's
## features; the tileset's encoding.
func _check_prim(prim: Dictionary, m: Dictionary) -> String:
	var attrs: Dictionary = prim.attributes
	var material := glb.material_name(prim)
	var pane := material in WorldLoader.GLASS
	if pane and m.kind != "pieces":
		return "material %s: glass is only allowed on pieces" % material
	var coloured := material == VERTEX_COLOURED or pane
	if (m.kind == "pieces" or m.kind == "decks") and not coloured and not (m.kind == "pieces" and material.begins_with(WorldLoader.SWATCH_PREFIX)):
		return "material %s: %s are drawn in %s only (and pieces in a swatch's material or glass)" % [material, m.kind, VERTEX_COLOURED]
	if coloured and not COLOURED_KINDS.has(m.kind):
		return "material %s: only pieces, decks and buildings are coloured per vertex" % material
	if attrs.size() != (4 if coloured else 3) or not attrs.has("POSITION") or not attrs.has("NORMAL") or not attrs.has("_FEATURE_ID_0") or (coloured and not attrs.has("COLOR_0")):
		return "attributes %s in material %s, not POSITION, NORMAL, _FEATURE_ID_0%s" % [attrs.keys(), material, " and COLOR_0" if coloured else ""]
	if not _known_materials.has(material):
		if material == "" or _material_of.call(material) == null:
			return "material %s is not one of the game's" % material
		_known_materials[material] = true
	if not coloured:
		# Drawn by the game's material of that name: its roughness and
		# metallic must be the factors (one table, game/materials.json).
		var f := glb.material_factors(prim)
		var game_material: Material = _material_of.call(material)
		var roughness: Variant = game_material.get_shader_parameter("roughness") if game_material is ShaderMaterial else null
		if game_material is ShaderMaterial and game_material.has_meta("awaiting_maps"):
			game_material.set_shader_parameter("albedo", glb.material_colour(prim))
		if game_material is ShaderMaterial and (game_material.get_shader_parameter("textured") == true or game_material.has_meta("awaiting_maps")):
			# Drawn in a swatch's maps, the roughness the map's as it is:
			# the tile's factor (the palette's) must be the map's mean
			# within SWATCH_ROUGHNESS (docs/LOOKS.md, Textures).
			var mean := float(game_material.get_shader_parameter("roughness_mean"))
			if absf(mean - float(f[0])) > SWATCH_ROUGHNESS or float(f[1]) != 0.0:
				return "material %s: roughness %s, metallic %s; the game draws its texture set's roughness map, mean %s, metallic 0 (a factor more than %s off the map's mean is refused)" % [material, f[0], f[1], mean, SWATCH_ROUGHNESS]
		elif roughness == null or absf(float(roughness) - float(f[0])) > 1e-6 or float(f[1]) != 0.0:
			return "material %s: roughness %s, metallic %s; the game's %s has roughness %s, metallic 0 (factors other than the game's table are drawn only in vertex-coloured materials)" % [material, f[0], f[1], material, roughness]
	var ids: Variant = prim.extensions.EXT_mesh_features.featureIds if prim.has("extensions") else null  # typed by Tiles3DGlb
	if not ids is Array or ids.size() != 1 or ids[0].attribute != 0.0 or ids[0].propertyTable != 0.0 or ids[0].featureCount < 1.0 or ids[0].featureCount > glb.features().size():
		return "EXT_mesh_features is not one feature id set on attribute 0 and table 0 naming 1 to %d features" % glb.features().size()
	return ""


## Every mesh node's quantization against the tile's address
## (docs/TILES3D_FORMAT.md, Positions): n from s_x (2n + 1 = s_x·65535/W, a
## whole odd number within QUANT_TOLERANCE), t_x = −n·W, s_z =
## (2n + 1)·H/65535, t_z = −n·H; n = 0 for ground and water. Each node's
## decode as placed (_quant) and its normals' factor (_normal_scale): q to
## base steps a = (2n + 1)·side/65535 per q, from origin k − sign·n·side.
## At n = 0, float32(a)·65535 rounds to side exactly (side a power of two:
## checked for 2^13 to 2^17, and the ratio is the same for every power of
## two), so q 65535 of a tile lands exactly where q 0 of its neighbour does.
func _quantization() -> bool:
	var size := tile_size_m(str(_expect.tile))
	if size.is_empty():
		return _fail("the address %s is not L/x/y" % _expect.tile)
	var w := size[0]
	var h := size[1]
	var sign: Vector3 = _placement.sign
	var k: Vector3 = _placement.k
	var m: Vector3 = _placement.m
	var side := float(_placement.side)
	for node: Dictionary in glb.mesh_nodes():
		var t: PackedFloat64Array = node.translation
		var s: PackedFloat64Array = node.scale
		var odd := s[0] * Q_MAX / w
		var whole := roundf(odd)
		if absf(odd - whole) > QUANT_TOLERANCE or int(whole) % 2 != 1:
			return _fail("node %d (%s): scale x %s is %s tile widths over 65535, not a whole odd number (the tile's rectangle grown by whole tiles)" % [node.node, node.name, s[0], odd])
		var n := (int(whole) - 1) / 2
		if absf(t[0] + n * w) > QUANT_TOLERANCE * w or absf(t[2] + n * h) > QUANT_TOLERANCE * h or absf(s[2] * Q_MAX / h - whole) > QUANT_TOLERANCE:
			return _fail("node %d (%s): translation %s and scale %s do not agree with n = %d over the tile's %s x %s m rectangle" % [node.node, node.name, t, s, n, w, h])
		if n != 0 and (node.kind == "ground" or node.kind == "water"):
			return _fail("node %d (%s): %s is quantized over a rectangle grown by %d tiles; ground and water have n = 0 (cut on the tile's sides)" % [node.node, node.name, node.kind, n])
		var a := float(2 * n + 1) * side / Q_MAX
		low = t[1] if is_nan(low) else minf(low, t[1])
		_quant[node.node] = {"a": a, "origin": Vector3(k.x - sign.x * n * side, t[1], k.z - sign.z * n * side), "s_y": s[1], "n": n}
		_normal_scale[node.node] = Vector3(1.0 / (sign.x * m.x * a), 1.0 / s[1], 1.0 / (sign.z * m.z * a))
	return true


func _decode(i: int) -> bool:
	glb.decode_view(i, _decoder)
	return true


## Positions of accessor `a` (under node `node`, for the messages), decoded
## once and placed.
func _positions_of(a: int, node: int) -> PackedVector3Array:
	var key := Vector2i(a, node)
	if not _positions.has(key):
		var stored := glb.positions(a)
		_positions[key] = stored if stored.is_empty() else _place(stored, node)
	return _positions[key]


## Quantized positions q decoded and placed (WorldSource.placement, the
## mesh node's _quant): base steps = sign · a · q + origin horizontally
## (float32: one rounding of a · q, exact for q 0 and, at n = 0, for q 65535
## (a · 65535 rounds to side); one of the sum, exact for those whole
## numbers below 2^24, as checked here), t_y + s_y · q vertically, then one
## multiply by m. A point on a side two tiles of one level share has the
## same q along it in both, so the same bits.
func _place(stored: PackedVector3Array, node: int) -> PackedVector3Array:
	if not _quant.has(node):
		_fail("node %d: positions of a node without a quantization" % node)
		return PackedVector3Array()
	var q: Dictionary = _quant[node]
	var sign: Vector3 = _placement.sign
	var m: Vector3 = _placement.m
	var a: float = q.a
	var steps := Transform3D(Basis.from_scale(Vector3(sign.x * a, float(q.s_y), sign.z * a)), q.origin) * stored
	# Every position's base steps from its tile's corner below 2^24 (float32
	# holds them to a fraction of a step there; a sum at or past it rounds to
	# 2^24 or beyond, never below: so the rounded values tell). 2^24 − 1
	# itself counts as beyond (outside_count). A tile's own numbers are
	# within a few of its sides (2^17 steps at most): this refuses a broken
	# quantization, never a far tile (tiles are placed by their address:
	# WorldLoader.tile_node).
	const LIMIT := 16777215.0
	var over := Tiles3DGlb.outside_count(steps, Vector3(-LIMIT, -1.0e30, -LIMIT), Vector3(LIMIT, 1.0e30, LIMIT))
	if over > 0:
		_fail("node %d: %d positions %s base steps from the tile's corner: at or past 2^24, beyond float32's whole numbers (a broken quantization)" % [node, over, Tiles3DGlb.bounds_of(steps)])
		return PackedVector3Array()
	return Transform3D(Basis.from_scale(Vector3(m.x, 1.0, m.z)), Vector3.ZERO) * steps


func _arrays(p: Dictionary) -> bool:
	# The accessors' roles, counts and sizes are Tiles3DGlb's checks; the
	# sizes read are checked again as a guard.
	var prim: Dictionary = p.prim
	var a := int(prim.attributes.POSITION)
	var n := glb.accessor_count(a)
	p.positions = _positions_of(a, int(p.node))
	if glb.error != "":
		return true
	if (p.positions as PackedVector3Array).size() != n:
		return _fail("POSITION accessor %d: %d positions read of %d" % [a, (p.positions as PackedVector3Array).size(), n])
	var indices := int(prim.indices)
	p.indices = glb.triangle_indices(indices, n)
	if glb.error != "":
		return true
	if _flip:
		# Mirrored on one axis: the winding back to front-facing (meshes and
		# collision faces read these indices).
		p.indices = Tiles3DGlb.swap_winding(p.indices)
	if (p.indices as PackedInt32Array).size() != glb.accessor_count(indices):
		return _fail("indices accessor %d: %d indices read of %d" % [indices, (p.indices as PackedInt32Array).size(), glb.accessor_count(indices)])
	var normals := PackedVector3Array()
	normals.resize(n)
	p.normals = normals
	p.words = glb.normal_words(int(prim.attributes.NORMAL))
	if glb.error != "":
		return true
	if (p.words as PackedInt32Array).size() != n:
		return _fail("NORMAL accessor %d: %d normals for %d positions" % [int(prim.attributes.NORMAL), (p.words as PackedInt32Array).size(), n])
	# Feature ids: checked all at once for the tile (_check_feature_ids).
	var ids := int(prim.attributes._FEATURE_ID_0)
	var acc := glb.accessor(ids, "_FEATURE_ID_0")
	if acc.is_empty():
		return true
	_feature_words.get_or_add(acc.componentType, PackedByteArray()).append_array(glb.accessor_bytes(ids, 4))
	if prim.attributes.has("COLOR_0"):
		p.colors = glb.colors(int(prim.attributes.COLOR_0))
		if glb.error == "" and (p.colors as PackedColorArray).size() != n:
			return _fail("COLOR_0 accessor %d: %d colours for %d positions" % [int(prim.attributes.COLOR_0), (p.colors as PackedColorArray).size(), n])
	return true


## Every feature id of the tile below its feature table's count, in one
## check (Tiles3DGlb.all_below) of all its primitives' ids.
func _check_feature_ids() -> bool:
	var table := glb.features().size()
	for component: float in _feature_words:
		var words: PackedByteArray = _feature_words[component]
		if not Tiles3DGlb.all_below(words, words.size() / 4, 4, 1 if component == 5121.0 else 2, mini(table, 65536)):
			return _fail("a feature id is not below the feature table's %d" % table)
	_feature_words = {}
	return true


func _normals(p: Dictionary, from: int, to: int) -> bool:
	glb.normals_into(int(p.prim.attributes.NORMAL), p.normals, from, to, p.words, _normal_scale[p.node])
	return true


func _mesh(m: Dictionary, prims: Array) -> bool:
	var mesh := ArrayMesh.new()
	var count := 0
	for p: Dictionary in prims:
		p.erase("words")
		var arrays := []
		arrays.resize(Mesh.ARRAY_MAX)
		arrays[Mesh.ARRAY_VERTEX] = p.positions
		arrays[Mesh.ARRAY_NORMAL] = p.normals
		arrays[Mesh.ARRAY_INDEX] = p.indices
		var format := 0
		if p.has("colors"):
			arrays[Mesh.ARRAY_COLOR] = p.colors
			# A vertex-coloured mesh carries its surface bytes: its material's
			# roughness and metallic factors (a piece's or deck's group's own,
			# docs/TILES3D_FORMAT.md, Materials), each as a byte 1 + round(f ·
			# 254) (0 is the material's own), the same for every vertex of the
			# primitive. Drawn without them, tile_lit.gdshader reads an
			# undefined value in the Compatibility renderer (measured, PHP-30).
			var f := glb.material_factors(p.prim)
			var one := WorldLoader.surface_custom0(1 + roundi(float(f[0]) * 254.0), 1 + roundi(float(f[1]) * 254.0))
			var n := (p.positions as PackedVector3Array).size()
			var surface := PackedByteArray()
			surface.resize(one.size() * n)
			for i in n:
				surface.encode_u64(i * 8, one.decode_u64(0))
			arrays[Mesh.ARRAY_CUSTOM0] = surface
			format = WorldLoader.SURFACE_FORMAT
		if (p.indices as PackedInt32Array).is_empty():
			continue
		mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays, [], {}, format)
		mesh.surface_set_material(mesh.get_surface_count() - 1, _material_of.call(p.material))
		mesh.surface_set_name(mesh.get_surface_count() - 1, p.material)
		count += (p.indices as PackedInt32Array).size() / 3
	triangles += count
	meshes.append({"kind": m.kind, "name": m.name, "node": m.node, "mesh": mesh, "triangles": count})
	return true


# --- Collision (level 0) ------------------------------------------------------------

## Reads every node's extras.collision (docs/TILES3D_FORMAT.md, Collision;
## their types and the hull meshes' shape checked by Tiles3DGlb), checks it
## against the meshes, and plans the units: trimesh faces per merged group,
## convex hulls. Strict where the contract leaves room: every drawn ground,
## water, pieces and decks mesh node carries its own trimesh on the
## contract's body and layer; every convex collider hangs under a buildings
## or barrier mesh node and uses its very POSITION accessor; each barrier
## mesh node has one hull per box (twelve triangles) of its eight corners; a buildings mesh node
## at least one hull. (Whether each building has all its hulls cannot be
## told: the format names no building; docs/TILES3D_DECISIONS.md, D20.)
func _plan_collision(by_node: Dictionary) -> bool:
	var convex := []
	var nodes: Array = glb.json.nodes
	var carried := {}
	var hulls_under := {}
	for i in nodes.size():
		var node: Dictionary = nodes[i]
		if not node.has("extras") or not node.extras.has("collision"):
			continue
		var c: Dictionary = node.extras.collision
		var shape: String = c.shape
		var body: String = c.body
		var layer: String = c.layer
		var mesh := int(c.mesh)
		if shape == "convex":
			var parent := glb.parent_of(i)
			if node.has("mesh") or not by_node.has(parent) or not by_node[parent].kind in HULL_KINDS:
				return _fail("node %d: a convex collider not under a buildings or barrier mesh node" % i)
			if body != "records" or layer != "world":
				return _fail("node %d: a convex collider on body %s, layer %s" % [i, body, layer])
			if not _positions_of_node.get(parent, {}).has(int(glb.json.meshes[mesh].primitives[0].attributes.POSITION)):
				return _fail("node %d: a hull whose POSITION is not its render mesh node's" % i)
			var hull_points := glb.accessor_count(int(glb.json.meshes[mesh].primitives[0].indices))
			if by_node[parent].kind != "buildings" and hull_points != 8:
				return _fail("node %d: a barrier hull of %d points, not a box's eight corners" % [i, hull_points])
			convex.append({"node": i, "mesh": mesh, "layer": layer, "body": body, "kind": by_node[parent].kind})
			hulls_under[parent] = int(hulls_under.get(parent, 0)) + 1
			continue
		if not by_node.has(i):
			return _fail("node %d: a %s collider that is not a drawn mesh node" % [i, shape])
		var kind: String = by_node[i].kind
		if TRIMESH_OF.get(kind, []) != [shape, body, layer]:
			return _fail("node %d (%s): collision %s on body %s, layer %s; the contract has %s" % [i, kind, shape, body, layer, TRIMESH_OF.get(kind, "none")])
		# Ground and water collide from a collision mesh of their own (the
		# drawn triangles less the skirts'), pieces and decks from their
		# drawn mesh (docs/TILES3D_FORMAT.md, Primitives, accessors,
		# features, collision).
		var skirted: bool = kind in SKIRTED
		if skirted == (mesh == by_node[i].mesh):
			return _fail("node %d (%s): a trimesh of mesh %d; the contract has %s" % [i, kind, mesh, "a collision mesh of its own" if skirted else "its own drawn mesh"])
		carried[i] = true
		var key := "%s/%s/%s/%s" % [body, layer, shape, kind if shape == "trimesh_backface" else ""]
		if not _groups.has(key):
			_groups[key] = {"body": body, "layer": layer, "type": shape, "kind": kind, "faces": PackedVector3Array(), "parts": []}
		var k := 0
		for p: Dictionary in _prims:
			if p.node != i:
				continue
			if not skirted:
				_groups[key].parts.append(p)
				continue
			# Collision primitive k: drawn primitive k's positions (Tiles3DGlb
			# checked it shares their POSITION), indices of its own, read
			# after the drawn arrays.
			var part := {"node": i, "kind": kind, "material": p.material, "prim": glb.json.meshes[mesh].primitives[k], "drawn": p}
			_units.append(["arrays", _collision_arrays.bind(part)])
			_groups[key].parts.append(part)
			k += 1
	for node: int in by_node:
		var kind: String = by_node[node].kind
		if TRIMESH_OF.has(kind) and not carried.has(node):
			return _fail("node %d (%s) draws without its collision" % [node, kind])
		if kind in HULL_KINDS:
			var hulls: int = hulls_under.get(node, 0)
			if hulls == 0:
				return _fail("node %d (%s) draws without convex hulls" % [node, kind])
			if kind != "buildings":
				var triangles := 0
				for p: Dictionary in _prims:
					if p.node == node:
						triangles += glb.accessor_count(int(p.prim.indices)) / 3
				if triangles != 12 * hulls:
					return _fail("node %d (%s): %d hulls for %d boxes (12 triangles each)" % [node, kind, hulls, triangles / 12.0])
	for key: String in _groups:
		var g: Dictionary = _groups[key]
		var total := 0
		for p: Dictionary in g.parts:
			total += glb.accessor_count(int(p.prim.indices))
		var faces := PackedVector3Array()
		faces.resize(total)
		g.faces = faces
		var at := 0
		for p: Dictionary in g.parts:
			var n := glb.accessor_count(int(p.prim.indices))
			for from in range(0, n, 3 * FACE_CHUNK):
				_units.append(["shape", _faces.bind(g, p, at, from, mini(from + 3 * FACE_CHUNK, n))])
			at += n
		_units.append(["shape" if g.body != "records" else "records", _trimesh.bind(g)])
	for from in range(0, convex.size(), CONVEX_PER_UNIT):
		_units.append(["records", _convex.bind(convex.slice(from, from + CONVEX_PER_UNIT))])
	return true


## A collision primitive's arrays: its drawn primitive's positions, its own
## triangle indices (below their count; in Godot's winding, as drawn).
func _collision_arrays(part: Dictionary) -> bool:
	part.positions = part.drawn.positions
	var n := (part.positions as PackedVector3Array).size()
	var a := int(part.prim.indices)
	part.indices = glb.triangle_indices(a, n)
	if glb.error != "":
		return true
	if _flip:
		part.indices = Tiles3DGlb.swap_winding(part.indices)
	if (part.indices as PackedInt32Array).size() != glb.accessor_count(a):
		return _fail("indices accessor %d: %d indices read of %d" % [a, (part.indices as PackedInt32Array).size(), glb.accessor_count(a)])
	return true


## Faces [from, to) of a primitive (Godot's winding, as drawn) into the group's array at `at`.
func _faces(g: Dictionary, p: Dictionary, at: int, from: int, to: int) -> bool:
	var faces: PackedVector3Array = g.faces
	var positions: PackedVector3Array = p.positions
	var indices: PackedInt32Array = p.indices
	for k in range(from, to):
		faces[at + k] = positions[indices[k]]
	# The same triangles' area for the ground (the debug text's unknown share),
	# in this unit: no unit more a tile.
	if g.kind == "ground":
		ground_m2 += WorldLoader.ground_m2(p.material, positions, indices, from, to)
	return true


func _trimesh(g: Dictionary) -> bool:
	var shape := ConcavePolygonShape3D.new()
	shape.backface_collision = g.type == "trimesh_backface"
	shape.set_faces(g.faces)
	var n: int = (g.faces as PackedVector3Array).size() / 3
	if g.body == "ground":
		collision_triangles += n
	var name := "Pieces" if g.kind == "pieces" else "Decks" if g.kind == "decks" else ""
	shapes.append({"body": g.body, "layer": g.layer, "type": g.type, "kind": g.kind, "name": name, "shape": shape, "triangles": n, "origin": Vector3.ZERO})
	g.faces = PackedVector3Array()
	return true


## The hulls of `list`, from the placed positions, each about its own middle:
## the points minus their mean rounded to whole metres (`origin`, where the
## shape's node goes; per axis only where that is exact, below). Jolt builds a hull in the coordinates it is given, in
## float32: thin hulls kilometres from the origin failed there ("Hull building
## failed, point N had an error of ..."; 29 of 39 280 hulls on a 12 km walk
## north at 60° N, all 4.8 km or more from the origin, none nearer;
## 2026-11-23), and the same points about their middle were built (all 29).
## Subtracting whole metres from a float32 below 2^24 m is exact, and the
## shape's node puts them back: the hull handed over is the placed points
## (Jolt then keeps it about its centre of mass, as it did before). A hull
## the engine still refuses fails the tile (TilesLoader._refused_hulls).
func _convex(list: Array) -> bool:
	for c: Dictionary in list:
		var prim: Dictionary = glb.json.meshes[c.mesh].primitives[0]
		# The render primitive's own POSITION accessor, under the collider's
		# parent's (the render mesh node's) transform: decoded once for both.
		var positions := _positions_of(int(prim.attributes.POSITION), glb.parent_of(int(c.node)))
		var points := PackedVector3Array()
		var sum := Vector3.ZERO
		for v in glb.plain_indices(int(prim.indices), positions.size()):
			points.append(positions[v])
			sum += positions[v]
		if glb.error != "":
			return true
		if points.is_empty():
			return _fail("node %d: a convex hull of no points" % int(c.node))
		var origin := (sum / points.size()).round()
		# Per axis, only where every point lies farther from zero than from the
		# middle (then p − origin is a multiple of p's float32 step, smaller
		# than p: exact); a hull straddling zero on an axis is near the origin
		# there and keeps that axis as it is.
		for axis in 3:
			for v in points:
				if absf(v[axis] - origin[axis]) > absf(v[axis]):
					origin[axis] = 0.0
					break
		var local := Transform3D(Basis.IDENTITY, -origin) * points
		if Transform3D(Basis.IDENTITY, origin) * local != points:
			return _fail("node %d: a convex hull's points about %s are not exactly its points" % [int(c.node), origin])
		var shape := ConvexPolygonShape3D.new()
		shape.points = local
		shapes.append({"body": c.body, "layer": c.layer, "type": "convex", "kind": c.kind, "name": "", "shape": shape, "triangles": 0, "origin": origin})
	return true
