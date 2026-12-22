extends WorldFiles
## Translate the implicit tree's logical names to immutable objects. A page
## arrives with its own availability bytes, tile hashes and child page hashes.
## All network requests use the normal Tiles3DFiles queue and its retry policy.

const CACHE := "user://world-objects-v1"
const CHANNEL := "/channels/v1.json"
var stalled: int:
	get: return transport.stalled
var transport := Tiles3DFiles.new("", true)
var session: Dictionary
var origin := ""
var pages := {}
var tiles := {}
var assets := {}
var _pending := {}
var _installed := {}
var _error := ""
var _install: Callable


func _init(pin: Dictionary) -> void:
	super("")
	session = pin
	add_child(transport)


func _over_http() -> bool:
	return true


func _valid(id: Variant) -> bool:
	return id is String and id.length() == 64 and id.is_valid_hex_number(false) and id == id.to_lower() and not id.contains("-") and not id.contains("+")


func _sha(bytes: PackedByteArray) -> String:
	var context := HashingContext.new()
	context.start(HashingContext.HASH_SHA256)
	context.update(bytes)
	return context.finish().hex_encode()


func _bad(why: String) -> PackedByteArray:
	_error = why
	return PackedByteArray()


func _save(id: String, bytes: PackedByteArray) -> bool:
	var dest := CACHE.path_join(id)
	var temp := dest + ".part-%d-%d" % [OS.get_process_id(), get_instance_id()]
	var f := FileAccess.open(temp, FileAccess.WRITE)
	if not f:
		return false
	var ok := f.store_buffer(bytes)
	f.close()
	if not ok or DirAccess.rename_absolute(temp, dest) != OK:
		DirAccess.remove_absolute(temp)
		return false
	return true


func _request(url: String) -> PackedByteArray:
	var result := []
	transport.queue(url, func(b: PackedByteArray) -> void: result.append(b), func() -> void: result.append(PackedByteArray()))
	while result.is_empty():
		await get_tree().process_frame
	return result[0]


func _object(id: Variant, release := false, refresh := false) -> PackedByteArray:
	if not _valid(id):
		return _bad("Invalid object digest")
	var path := CACHE.path_join(id)
	if _pending.has(id):
		var shared: Array = _pending[id]
		while shared.is_empty():
			await get_tree().process_frame
		return shared[0]
	if not refresh and FileAccess.file_exists(path):
		var hit := FileAccess.get_file_as_bytes(path)
		if not hit.is_empty() and _sha(hit) == id:
			return hit
		push_warning("Damaged cached object %s, fetching again" % id)
		DirAccess.remove_absolute(path)
	var waiters := []
	_pending[id] = waiters
	var url := origin + ("/releases/%s.json" if release else "/objects/%s") % id
	var bytes := await _request(url + ("?retry=1" if refresh else ""))
	if not refresh and not bytes.is_empty() and _sha(bytes) != id:
		bytes = await _request(url + "?retry=1")
	if bytes.is_empty() or _sha(bytes) != id:
		bytes = _bad("Missing or corrupt object " + id)
	elif not _save(id, bytes):
		bytes = _bad("Could not cache " + id)
	waiters.append(bytes)
	_pending.erase(id)
	return bytes


func _json(bytes: PackedByteArray) -> Dictionary:
	if bytes.is_empty():
		return {}
	var data: Variant = JSON.parse_string(bytes.get_string_from_utf8())
	return data if data is Dictionary else {}


func open(url: String, install: Callable) -> String:
	_install = install
	transport.stall_s = stall_s
	if not (url.begins_with("https://") or url.begins_with("http://127.0.0.1:")) or not url.ends_with(CHANNEL) or url.contains("@") or url.contains("?") or url.contains("#"):
		return "Expected an HTTPS world channel ending in " + CHANNEL
	if DirAccess.make_dir_recursive_absolute(CACHE) != OK:
		return "Cannot open world cache"
	origin = url.trim_suffix(CHANNEL)
	if session.is_empty():
		var pointer := _json(await _request(url + "?session=" + str(Time.get_unix_time_from_system())))
		if pointer.get("version") != 1 or not _valid(pointer.get("release")):
			return "Invalid hosted world channel " + url
		session.release = pointer.release
	var manifest := _json(await _object(session.release, true))
	if manifest.get("version") != 1 or not manifest.get("roots") is Dictionary:
		return "Invalid hosted release %s. %s" % [session.release, _error]
	if manifest.get("materials") != FileAccess.get_sha256("res://materials.json"):
		return "Incompatible player materials for release " + str(session.release)
	assets = _json(await _object(manifest.get("assets")))
	if not assets.get("trees") is Dictionary or not assets.get("swatches") is Dictionary:
		return "Invalid asset index. " + _error
	if not _valid(manifest.get("tileset")) or not _valid(manifest.get("library")):
		return "Missing tileset or library digest"
	pages = manifest.roots
	tiles["tileset.json"] = {"hash":manifest.get("tileset")}
	tiles["library.json"] = {"hash":manifest.get("library")}
	if manifest.has("preview"):
		set_meta("preview", true)
	set_meta("release_id", session.release)
	set_meta("tileset_digest", manifest.tileset)
	print("HOSTED RELEASE ", session.release)
	return ""


func forget(path: String) -> void:
	var key := path.trim_prefix("hosted/")
	var page: Dictionary = _installed.get(key, {})
	for child in page.get("children", {}):
		pages.erase(child)
	for tile in page.get("tiles", {}):
		tiles.erase(tile)
	_installed.erase(key)


func _asset(name: String) -> bool:
	if _installed.has(name):
		return true
	if name.begins_with("trees/"):
		var tree: Variant = assets.trees.get(name.trim_prefix("trees/"))
		if not tree is Dictionary:
			return false
		if (await _object(tree.get("hash"))).is_empty():
			return false
		if not _install.call(name, tree, CACHE.path_join(tree.hash)):
			return false
	elif name.begins_with("swatches/"):
		var swatch: Variant = assets.swatches.get(name.trim_prefix("swatches/"))
		if not swatch is Dictionary or not swatch.get("etc2") is Dictionary or not swatch.get("s3tc") is Dictionary:
			return false
		var maps: Dictionary = swatch.get("etc2" if OS.has_feature("etc2") and not OS.has_feature("s3tc") else "s3tc", {})
		var textures := {}
		for map in ["basecolor", "normal", "roughness"]:
			var id: Variant = maps.get(map)
			if (await _object(id)).is_empty():
				return false
			if _installed.has(name):
				return true
			var texture := CompressedTexture2D.new()
			if texture.load(CACHE.path_join(id)) != OK:
				return false
			textures[map] = texture
		if not _install.call(name, swatch, textures):
			return false
	else:
		return false
	_installed[name] = true
	return true


func _resolve(path: String) -> PackedByteArray:
	var key := path.get_slice("?", 0).trim_prefix("hosted/")
	if pages.has(key):
		var page := _json(await _object(pages[key]))
		if not page.get("children") is Dictionary or not page.get("tiles") is Dictionary or not page.get("subtree") is String:
			return _bad("Invalid index page %s. %s" % [key, _error])
		pages.merge(page.children)
		tiles.merge(page.tiles)
		_installed[key] = page
		return Marshalls.base64_to_raw(page.subtree)
	var entry: Variant = tiles.get(key)
	if not entry is Dictionary or not _valid(entry.get("hash")) or not entry.get("assets",[]) is Array:
		return _bad("Missing entry " + key)
	for name: Variant in entry.get("assets", []):
		if not name is String:
			return _bad("Invalid dependency for " + key)
		if not await _asset(name):
			return _bad("Failed asset %s for %s. %s" % [name,key,_error])
	return await _object(entry.hash, false, path.contains("retry=1"))


func fetch(path: String) -> PackedByteArray:
	queued += 1
	_busy += 1
	var bytes := await _resolve(path)
	_busy -= 1
	if bytes.is_empty():
		reasons[path] = _error
		_fail(path)
	else:
		arrived += 1
	return bytes


func queue(path: String, done: Callable, on_failed := Callable()) -> void:
	# Even a cache hit must complete after the caller finishes scheduling.
	_busy += 1
	await get_tree().process_frame
	_busy -= 1
	var bytes := await fetch(path)
	if not bytes.is_empty():
		done.call(bytes)
	elif on_failed.is_valid():
		on_failed.call()
