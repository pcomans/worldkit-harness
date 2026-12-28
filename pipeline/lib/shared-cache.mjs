// An operator configures a private, trusted rclone remote once per machine.
// Upload only solver files and the explicit list of committed fetch outputs.
import { loadPlace } from "./place.mjs";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, readlinkSync, chmodSync, copyFileSync, symlinkSync, linkSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { digest, fileDigest, inventory, member, verify } from "./file-inventory.mjs";

export function cacheRoot() {
  const path = process.env.WK_CACHE_ROOT || join(homedir(), ".worldkit-cache");
  if (!path.startsWith("/")) throw Error("WK_CACHE_ROOT must be absolute");
  return path;
}

export function remote(name, variable = "WK_CACHE_REMOTE") {
  const root = process.env[variable];
  if (!root || !/^(?:[\w-]+:|\/)/u.test(root)) throw Error("Expected " + variable + " as remote:bucket or absolute test directory");
  return root.replace(/\/$/u, "") + "/" + name;
}

export function transfer(args, allowMissing = false) {
  const result = spawnSync("rclone", [...args, "--retries", "3", "--retries-sleep", "1s"], {
    encoding: "utf8", stdio: ["ignore", "ignore", "pipe"],
  });
  if (result.error) throw result.error;
  if (allowMissing && [3, 4].includes(result.status)) return false;
  if (result.status !== 0) throw Error(`rclone ${args[0]} failed (${result.status}): ${result.stderr}`);
  return true;
}

// B2 can report a single-object copy as a successful empty prefix, even
// when the stage listing contains the object. Select the exact key from
// that listing for both directions and never infer a hit from exit status.
function solverFolder(stage, key) {
  if (!/^[a-z]+$/u.test(stage) || !/^[a-f0-9]{64}$/u.test(key)) throw Error("Invalid solver address");
  return remote("solutions/" + stage);
}

export function restoreSolution(stage, key, path) {
  if (!process.env.WK_CACHE_REMOTE) return false;
  if (lstatSync(path, {throwIfNoEntry:false})) throw Error("Expected fresh solver target: " + path);
  using temp = mkdtempDisposableSync(join(dirname(path), ".restore-"));
  const from = solverFolder(stage, key);
  if (!transfer(["copy", from, temp.path, "--max-depth", "1", "--include", "/" + key], true)) return false;
  const incoming = join(temp.path, key);
  if (!lstatSync(incoming, {throwIfNoEntry:false})?.isFile()) return false;
  renameSync(incoming, path);
  return true;
}

export function publishSolution(stage, key, path) {
  if (!process.env.WK_CACHE_REMOTE) return;
  const to = solverFolder(stage, key);
  using temp = mkdtempDisposableSync(join(dirname(path), ".publish-"));
  linkSync(path, join(temp.path, key));
  // Independently verified solutions may contain different run timestamps.
  // Never replace a remote winner. The restoring reader validates the full archive.
  transfer(["copy", temp.path, to, "--ignore-existing", "--max-depth", "1"]);
}

const pinFile = place => join(dirname(resolve(place)), "downloads.lock.json");

const sha = /^[a-f0-9]{64}$/u;
export function snapshotData(id) {
  if (!sha.test(id)) throw Error("Invalid download snapshot");
  return member(cacheRoot(), "snapshots/" + id + "/data");
}

// Only links created by WorldKit can be switched. Never overwrite an
// operator's directory, including an older unversioned data store.
function checkLink(dir) {
  const path = join(dir,"data");
  const stat = lstatSync(path,{throwIfNoEntry:false});
  if (!stat) return null;
  if (stat.isSymbolicLink()) {
    const target = resolve(dir,readlinkSync(path));
    const rel = relative(join(cacheRoot(),"snapshots"),target);
    if (/^[a-f0-9]{64}\/data$/u.test(rel)) return target;
  }
  throw Error(path + ": Preserve existing data before switching to versioned snapshots");
}

function switchLink(dir,data) {
  if (checkLink(dir) === data) return;
  using temp = mkdtempDisposableSync(join(dir,".link-"));
  const link = join(temp.path,"data");
  symlinkSync(data,link);
  renameSync(link,join(dir,"data"));
}

// The fetch supplies staged paths and final names. No directory-wide
// upload from a checkout or the shared object store.
export function acquiredFiles(place, outputs) {
  const root = join(dirname(resolve(place)), "data");
  const files = Object.create(null);
  for (const [file, path] of outputs) {
    const name = relative(root, path);
    member(root, name);
    if (lstatSync(file).isDirectory()) {
      for (const [child, hash] of Object.entries(inventory(file))) files[name + "/" + child] = hash;
    } else files[name] = fileDigest(file);
  }
  return files;
}

function entries(place,pin) {
  const recipe = JSON.parse(readFileSync(place));
  const declared = new Set([recipe.osm, recipe.terrain, recipe.structure_inventory?.file,
    "data/clip.geojson", ...(recipe.areas ?? []).map(a => "data/terrain-" + a.name + ".tif")]);
  const files = Object.entries(pin.files);
  if (!files.length) throw Error(place + ": empty download manifest");
  for (const [name,hash] of files) {
    member(cacheRoot(), "objects/" + name);
    if (!sha.test(hash) || (!declared.has("data/" + name) &&
        !/^point-cloud\/.+\.(json|laz|las|zst)$/u.test(name)))
      throw Error(place + ": invalid download " + name);
  }
  for (const path of [recipe.osm,recipe.terrain,recipe.structure_inventory?.file].filter(Boolean))
    if (!path.startsWith("data/") || !Object.hasOwn(pin.files,path.slice(5)))
      throw Error(place + ": missing download " + path);
  return files;
}

function checkFile(path,hash) {
  if (!lstatSync(path).isFile() || fileDigest(path) !== hash) throw Error("Changed download: " + path);
}

/** The SHA-256 of each file, read many at a time (file-digests.mjs). */
export function fileDigests(paths) {
  if (!paths.length) return [];
  const run = spawnSync(process.execPath,[join(import.meta.dirname,"file-digests.mjs")],
    {input: JSON.stringify(paths), encoding: "utf8", maxBuffer: 1 << 30, env: {...process.env, UV_THREADPOOL_SIZE: "64"}});
  if (run.status !== 0) throw Error("Could not read the data: " + (run.error?.message ?? run.stderr));
  return JSON.parse(run.stdout);
}

/** Objects are named by their content. All are read. */
function checkObjects(paths) {
  const digests = fileDigests(paths);
  for (const [i,path] of paths.entries())
    if (!lstatSync(path).isFile() || digests[i] !== basename(path)) throw Error("Changed download: " + path);
}

function install(source,target,hash) {
  mkdirSync(dirname(target),{recursive:true});
  try { linkSync(source,target); }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    checkFile(target,hash);
  }
}

function syncObjects(objects, hashes, work, restore, address = remote("objects")) {
  const list = join(work,"files");
  writeFileSync(list,hashes.join("\n")+"\n");
  const flags = ["--files-from-raw",list];
  if (restore) {
    const target = join(work,"restore");
    transfer(["copy",address,target,...flags,"--no-traverse"]);
    verify(target,Object.fromEntries(hashes.map(h => [h,h])));
    for (const hash of hashes) {
      const file = join(target,hash);
      chmodSync(file,0o400);
      install(file,join(objects,hash),hash);
    }
  } else {
    // Compare the filtered destination listing in bulk. An individual HEAD
    // for every cached object makes even metadata-only updates expensive.
    transfer(["copy",objects,address,...flags,"--immutable","--checksum"]);
    transfer(["check",objects,address,"--files-from-raw",list]);
  }
}

function materialize(place,pin,source) {
  const id = digest(JSON.stringify(pin)), data = snapshotData(id);
  const objects = member(cacheRoot(),"objects");
  mkdirSync(objects,{recursive:true});
  const files = entries(place,pin);
  const unique = new Map(files.map(([name,hash]) => [hash,name]));
  const missing = [];
  using work = mkdtempDisposableSync(join(cacheRoot(),".objects-"));
  checkObjects([...unique.keys()].map((hash) => member(objects,hash)).filter((obj) => existsSync(obj)));
  for (const [hash,name] of unique) {
    const obj = member(objects,hash);
    if (existsSync(obj)) continue;
    if (existsSync(member(data,name))) {
      const surviving = member(data,name);
      checkFile(surviving,hash);
      install(surviving,obj,hash);
    } else if (source) {
      const file = member(source,name);
      checkFile(file,hash);
      chmodSync(file,0o400);
      install(file,obj,hash);
    } else missing.push(hash);
  }
  if (missing.length) {
    if (!process.env.WK_CACHE_REMOTE) throw Error("Missing download " + unique.get(missing[0]) + ". Configure WK_CACHE_REMOTE to restore it.");
    syncObjects(objects,missing,work.path,true);
  }
  // Publish a complete directory in one rename. Concurrent builders can
  // converge on the same immutable snapshot without changing one another.
  const fresh = !existsSync(data);
  const dest = fresh ? join(work.path,"data") : data;
  if (!fresh) {
    for (const name of readdirSync(data,{recursive:true})) {
      const path = member(data,name);
      if (!lstatSync(path).isDirectory() && !Object.hasOwn(pin.files,name))
        throw Error("Unrecorded download: " + path);
    }
  }
  for (const [name,hash] of files) {
    const file = member(dest,name), obj = join(objects,hash);
    const info = lstatSync(file,{throwIfNoEntry:false});
    if (!info) install(obj,file,hash);
    else if (info.ino !== lstatSync(obj).ino) throw Error("Changed download: " + file);
  }
  if (fresh) {
    mkdirSync(dirname(data),{recursive:true});
    try { renameSync(dest,data); }
    catch (e) {
      if (!["EEXIST","ENOTEMPTY"].includes(e.code)) throw e;
      verify(data,pin.files);
    }
  }
  return id;
}

export function publishDownloads(pin,id,variable = "WK_CACHE_REMOTE") {
  if (!process.env[variable]) return;
  const address = remote("objects",variable);
  const receipt = join(dirname(snapshotData(id)), "sent-" + digest(address));
  if (existsSync(receipt)) return;
  using work = mkdtempDisposableSync(join(cacheRoot(),".sync-"));
  syncObjects(join(cacheRoot(),"objects"),[...new Set(Object.values(pin.files))],work.path,false,address);
  writeFileSync(receipt,id);
}

// Stage all writes under the shared volume. The fetch never writes
// through a checkout's active data link, even for an interrupted refresh.
export async function stageDownload(place,run) {
  const dir = dirname(resolve(place)), root = cacheRoot();
  mkdirSync(dir,{recursive:true});
  mkdirSync(root,{recursive:true});
  checkLink(dir);
  using work = mkdtempDisposableSync(join(root,".fetch-"));
  const staged = join(work.path,basename(place)), data = join(work.path,"data");
  mkdirSync(data);
  const metadata = [basename(place),"catalog.json","sources.json","ATTRIBUTION.md"];
  const identity = name => {
    const path = member(dir,name);
    return existsSync(path) ? fileDigest(path) : null;
  };
  const before = new Map([...metadata,"downloads.lock.json"].map(name => [name,identity(name)]));
  for (const name of metadata) {
    const file = member(dir,name);
    if (existsSync(file)) copyFileSync(file,join(work.path,name));
  }
  if (existsSync(pinFile(place))) {
    const previous = JSON.parse(readFileSync(pinFile(place)));
    const snapshot = snapshotData(digest(JSON.stringify(previous)));
    const inventory = JSON.parse(readFileSync(place)).structure_inventory?.file;
    for (const [name,hash] of Object.entries(previous.files)) {
      // Reuse only inputs that the metered fetch verifies against its
      // upstream pin. The fetch writes all new bytes to separate paths.
      if (!name.startsWith("point-cloud/") && "data/"+name !== inventory) continue;
      const file = member(snapshot,name);
      if (!existsSync(file)) continue;
      checkFile(file,hash);
      install(file,member(data,name),hash);
    }
  }
  const files = await run(staged);
  const pin = {sources:fileDigest(join(work.path,"sources.json")),files};
  const id = materialize(staged,pin,data);
  using commit = mkdtempDisposableSync(join(dir,".commit-"));
  const names = metadata.filter(n => existsSync(join(work.path,n)) &&
    (n !== basename(place) || before.get(n) === null));
  for (const name of names) copyFileSync(join(work.path,name),join(commit.path,name));
  writeFileSync(join(commit.path,"downloads.lock.json"),JSON.stringify(pin)+"\n");
  const lock = join(dir,".promoting-downloads");
  mkdirSync(lock);
  try {
    checkLink(dir);
    for (const [name,hash] of before)
      if (identity(name) !== hash) throw Error(name + " changed during fetch. Keeping checkout inputs.");
    for (const name of [...names,"downloads.lock.json"]) renameSync(join(commit.path,name),join(dir,name));
    switchLink(dir,snapshotData(id));
  } finally {
    rmdirSync(lock);
  }
  try { publishDownloads(pin,id); }
  catch (cause) { throw Error("Local snapshot saved. Cache sync failed: " + cause.message,{cause}); }
  return id;
}

export function ensureDownloads(place) {
  const path = pinFile(place), dir = dirname(path);
  if (!existsSync(path)) {
    // An ignored link survives git checkout, even across cache roots.
    const data = join(dir,"data");
    if (lstatSync(data,{throwIfNoEntry:false})?.isSymbolicLink() &&
        /\/snapshots\/[a-f0-9]{64}\/data$/u.test(resolve(dir,readlinkSync(data))))
      throw Error(path + ": missing for managed snapshot at " + data + ". Restore the matching lock or detach the link.");
    return;
  }
  checkLink(dir);
  const pin = JSON.parse(readFileSync(path));
  if (pin.sources !== fileDigest(join(dir,"sources.json"))) throw Error(path + ": sources.json changed");
  const id = materialize(place,pin);
  // Several commands may start on one checkout at once: only a link that has to change is taken for one of them.
  if (checkLink(dir) !== snapshotData(id)) {
    const lock = join(dir,".promoting-downloads");
    mkdirSync(lock);
    try {
      if (digest(JSON.stringify(JSON.parse(readFileSync(path)))) !== id ||
          fileDigest(join(dir,"sources.json")) !== pin.sources) throw Error(path + " changed during restore");
      switchLink(dir,snapshotData(id));
    } finally { rmdirSync(lock); }
  }
  publishDownloads(pin,id);
  return id;
}

// A direct build resolves its inputs once. The solver subprocess reads
// the same tiny set of metadata and the same snapshot as the JS builder.
export function buildInputs() {
  let work;
  return {
    recipe(path) {
      const { placePath, downloadId } = this.pin(path);
      const place = loadPlace(placePath);
      const base = dirname(resolve(path));
      if (downloadId && place.world) place.world = resolve(base, JSON.parse(readFileSync(placePath)).world);
      // Arguments under the managed data link follow the same snapshot.
      // Survey descriptions and standalone inventories may live elsewhere.
      const input = file => {
        if (!downloadId || !file) return file;
        const rel = relative(base, resolve(file));
        return rel === "data" || rel.startsWith("data/") ? join(dirname(placePath),rel) : file;
      };
      return { placePath, downloadId, place, input };
    },
    pin(place) {
      const downloadId = ensureDownloads(place);
      if (!downloadId) return {placePath:place,downloadId};
      const dir = dirname(resolve(place));
      work = mkdtempDisposableSync(join(cacheRoot(),".build-"));
      for (const name of [basename(place),"sources.json","downloads.lock.json"])
        copyFileSync(member(dir,name),join(work.path,name));
      const pin = JSON.parse(readFileSync(join(work.path,"downloads.lock.json")));
      if (digest(JSON.stringify(pin)) !== downloadId || fileDigest(join(work.path,"sources.json")) !== pin.sources)
        throw Error("Acquisition changed during build setup");
      symlinkSync(snapshotData(downloadId),join(work.path,"data"));
      return {placePath:join(work.path,basename(place)),downloadId};
    },
    [Symbol.dispose]() { work?.[Symbol.dispose](); },
  };
}

export function checkSurveyNodes(place, hashes, expected) {
  const pin = JSON.parse(readFileSync(pinFile(place)));
  if (digest(JSON.stringify(pin)) !== expected ||
      pin.sources !== fileDigest(join(dirname(place),"sources.json")))
    throw Error("Survey acquisition manifest changed during the build");
  const {files} = pin;
  const dir = dirname(place);
  const {point_cloud} = JSON.parse(readFileSync(join(dir,"sources.json")));
  const folder = relative(join(dir, "data"), resolve(dir, point_cloud.folder));
  if (!Object.keys(hashes).length) throw Error("Missing wall survey ledger");
  for (const [key, sha] of Object.entries(hashes)) {
    const name = folder + "/ept-data/" + key + ".laz";
    if (files[name] !== sha) throw Error(`Wall fit used different survey bytes: ${name}`);
  }
}
