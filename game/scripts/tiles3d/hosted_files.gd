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
signal texture_failed(asset: String, reason: String)
var _loading := {}
var _failed := {}
var _ranks := {}
var _consumers := {}
class Admission:
	var path: String
	var obsolete := false


var _scheduled: Array[Admission] = []
var _obsolete := 0


## Count logical slots in the current view. The HTTP transport still caps
## actual transfers across all views, including requests already on the wire.
func busy() -> int:
	return super() - _obsolete


## Distance to the closest consumer wins, even for a shared map. Rebuild
## from current demand so an unloaded tile cannot hold its old priority.
func reprioritize(demand: Dictionary) -> void:
	_obsolete = 0
	for job: Admission in _scheduled:
		job.obsolete = not demand.has(job.path)
		if job.obsolete:
			_obsolete += 1
	_ranks.clear()
	for path: String in demand:
		var key := path.trim_prefix("hosted/")
		var rank: float = demand[path]
		if pages.has(key):
			_ranks[pages[key]] = rank
			continue
		var entry: Dictionary = tiles.get(key, {})
		if not _valid(entry.get("hash")):
			continue
		_ranks[entry.hash] = minf(rank, _ranks.get(entry.hash, INF))
		if not entry.get("assets", []) is Array:
			continue
		for name: Variant in entry.get("assets", []):
			if not name is String or _installed.has(name):
				continue
			_ranks[name] = minf(rank, _ranks.get(name, INF))
	for id: String in _consumers:
		for name: String in _consumers[id]:
			_ranks[id] = minf(_ranks.get(id, INF), _ranks.get(name, INF) + _consumers[id][name])


func _rank(url: String) -> float:
	return _ranks.get(url.get_slice("?", 0).get_file(), INF)


func textures_pending() -> bool:
	return not _loading.is_empty()


func _init(pin: Dictionary) -> void:
	super("")
	session = pin
	transport.http_priority = _rank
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


## Start each unique asset once. Tree meshes are required for placement.
## Swatches can draw immediately with their baked colour and roughness.
func _prepare(asset: String) -> bool:
	if _installed.has(asset) or _loading.has(asset):
		return true
	if _failed.has(asset):
		return false
	if asset.begins_with("trees/"):
		var tree: Variant = assets.trees.get(asset.trim_prefix("trees/"))
		if not tree is Dictionary or not _valid(tree.get("hash")):
			return false
		_loading[asset] = {}
		_track(asset, tree.hash, 0.0)
		_tree(asset, tree)
		return true
	if not asset.begins_with("swatches/"):
		return false
	var spec: Variant = assets.swatches.get(asset.trim_prefix("swatches/"))
	if not spec is Dictionary or not spec.get("etc2") is Dictionary or not spec.get("s3tc") is Dictionary:
		return false
	var maps: Dictionary = spec.etc2 if OS.has_feature("etc2") and not OS.has_feature("s3tc") else spec.s3tc
	for key in ["basecolor", "normal", "roughness"]:
		if not _valid(maps.get(key)):
			return false
	if not _install.call(asset, spec, {}):
		return false
	_loading[asset] = {}
	for key in ["basecolor", "normal", "roughness"]:
		_track(asset, maps[key], 100.0)
		_map(asset, spec, key, maps[key])
	return true


func _track(asset: String, id: String, bias: float) -> void:
	if not _consumers.has(id):
		_consumers[id] = {}
	_consumers[id][asset] = bias
	_ranks[id] = minf(_ranks.get(id, INF), _ranks.get(asset, INF) + bias)


func _untrack(asset: String, id: String) -> void:
	_consumers[id].erase(asset)
	if _consumers[id].is_empty():
		_consumers.erase(id)


func _tree(asset: String, spec: Dictionary) -> void:
	var bytes := await _object(spec.hash)
	_untrack(asset, spec.hash)
	if not bytes.is_empty() and _install.call(asset, spec, CACHE.path_join(spec.hash)):
		_installed[asset] = true
	else:
		_failed[asset] = "Failed tree " + asset + " " + spec.hash
	_loading.erase(asset)


func _map(asset: String, spec: Dictionary, key: String, id: String) -> void:
	var bytes := await _object(id)
	_untrack(asset, id)
	if _failed.has(asset):
		return
	var texture := CompressedTexture2D.new()
	if not bytes.is_empty() and texture.load(CACHE.path_join(id)) == OK:
		var textures: Dictionary = _loading[asset]
		textures[key] = texture
		if textures.size() < 3:
			return
		if _install.call(asset, spec, textures):
			_installed[asset] = true
			_loading.erase(asset)
			return
	_loading.erase(asset)
	_failed[asset] = "Failed texture %s/%s (%s)" % [asset, key, id]
	texture_failed.emit(asset, _failed[asset])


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
		if not name is String or not _prepare(name):
			return _bad("Invalid dependency %s for %s" % [name, key])
	var geometry := await _object(entry.hash, false, path.contains("retry=1"))
	if geometry.is_empty():
		return _bad("Failed geometry %s for %s. %s" % [entry.hash, key, _error])
	for name: String in entry.get("assets", []):
		while name.begins_with("trees/") and _loading.has(name):
			await get_tree().process_frame
	for name: String in entry.get("assets", []):
		if _failed.has(name):
			return _bad(_failed[name] + " for " + key)
	return geometry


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
	var job := Admission.new()
	job.path = path.get_slice("?", 0)
	_scheduled.append(job)
	# Even a cache hit must complete after the caller finishes scheduling.
	_busy += 1
	await get_tree().process_frame
	_busy -= 1
	var bytes := await fetch(path)
	_scheduled.erase(job)
	if job.obsolete:
		_obsolete -= 1
	if not bytes.is_empty():
		done.call(bytes)
	elif on_failed.is_valid():
		on_failed.call()
