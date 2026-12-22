extends SceneTree
## Authoring only. Recover each closed contour from the front rim of
## Godot's shaped TextMesh, including counters and detached glyph marks.

func outlines(mesh: TextMesh) -> Array:
	var faces := mesh.get_faces()
	var edges := {}
	for i in range(0, faces.size(), 3):
		var a := faces[i]
		var b := faces[i + 1]
		var c := faces[i + 2]
		if minf(a.z, minf(b.z, c.z)) == maxf(a.z, maxf(b.z, c.z)):
			continue
		for pair in [[a, b], [b, c], [c, a]]:
			if pair[0].z == pair[1].z and pair[0].z > 0 and pair[0] != pair[1]:
				var p := Vector2(pair[0].x, pair[0].y)
				if edges.has(p):
					return []
				edges[p] = Vector2(pair[1].x, pair[1].y)
	var rings := []
	for start: Vector2 in edges.keys():
		if not edges.has(start):
			continue
		var point := start
		var ring := []
		while true:
			if not edges.has(point):
				return []
			ring.append([point.x, point.y])
			var next: Vector2 = edges[point]
			edges.erase(point)
			point = next
			if point == start:
				break
		rings.append(ring)
	return rings


func _initialize() -> void:
	var args := OS.get_cmdline_user_args()
	var request = JSON.parse_string(FileAccess.get_file_as_string(args[0]))
	var mesh := TextMesh.new()
	mesh.font = ThemeDB.fallback_font
	if request.font:
		var custom := FontFile.new()
		if custom.load_dynamic_font(request.font) != OK:
			printerr("Cannot open font ", request.font)
			quit(1)
			return
		mesh.font = custom
	var face := FontVariation.new()
	face.base_font = mesh.font
	face.spacing_glyph = request.tracking
	mesh.font = face
	mesh.font_size = 48
	mesh.pixel_size = 1.0
	mesh.depth = 1.0
	var results := []
	for text in request.strings:
		for i in text.length():
			if not mesh.font.has_char(text.unicode_at(i)):
				printerr("Missing glyph in ", text)
				quit(1)
				return
		mesh.text = text
		var rings := outlines(mesh)
		if rings.is_empty():
			printerr("No closed contours for ", text)
			quit(1)
			return
		results.append(rings)
	var out := FileAccess.open(args[1], FileAccess.WRITE)
	if not out:
		printerr("Cannot write font contours ", args[1])
		quit(1)
		return
	out.store_string(JSON.stringify(results, "", true, true))
	out.close()
	quit()
