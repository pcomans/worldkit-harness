// [Build the world] Archive a completed scratch job or a separate private reference folder.
//   node tools/scratch-archive.mjs complete <job|reference> <folder-name>
//   node tools/scratch-archive.mjs restore <job|reference> <digest> <fresh-folder-name>
import { constants, copyFileSync, lstatSync, mkdirSync, mkdtempDisposableSync, readFileSync,
  realpathSync, renameSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { digest, fileDigest, inventory, member, verify } from "../pipeline/lib/file-inventory.mjs";
import { transfer } from "../pipeline/lib/shared-cache.mjs";

const sha = /^[a-f0-9]{64}$/u;
function target(value) {
  if (value && isAbsolute(value)) return realpathSync(value);
  if (!/^[\w-]+:[\w.-]+$/u.test(value)) throw Error("Expected a private remote:bucket");
  return value;
}

function separate(a,b) {
  if (a === b || a.startsWith(b+"/") || b.startsWith(a+"/") ||
      (!isAbsolute(a) && !isAbsolute(b) && a.split(":")[1] === b.split(":")[1]))
    throw Error("Use separate roots and buckets for private references");
}

function location(kind,name,env) {
  if (!["job","reference"].includes(kind) || !name || /^[.]/u.test(name) || name.includes("/"))
    throw Error("Expected job or reference and one folder name");
  const privateRefs = kind === "reference";
  const cache = target(env.WK_CACHE_REMOTE);
  const remote = privateRefs ? target(env.WK_REFERENCE_REMOTE) : cache;
  const root = realpathSync(privateRefs ? env.WK_REFERENCE_ROOT : env.WK_SCRATCH);
  if (privateRefs) separate(remote,cache);
  if (privateRefs || env.WK_REFERENCE_ROOT)
    separate(realpathSync(env.WK_SCRATCH),realpathSync(env.WK_REFERENCE_ROOT));
  if (isAbsolute(remote)) separate(root,remote);
  return {root, folder:member(root,name), remote:remote+"/archives/"+kind};
}

function validate(kind,root,{version,scope,files,executables}) {
  if (version !== 1 || scope !== kind || !files || !Object.keys(files).length ||
      !Array.isArray(executables) || executables.some(n=>!Object.hasOwn(files,n)))
    throw Error("Invalid or empty archive manifest");
  for (const [name,hash] of Object.entries(files)) {
    member(root,name);
    if (!sha.test(hash) || /(^|\/)\.|\.(tmp|part|pem|key|env|lock)$/iu.test(name) ||
        (kind === "job" && !/\.(json|txt|log|csv|bin|glb|msh|obj|npy|npz)$/iu.test(name)))
      throw Error("Unsupported archive member: "+name);
  }
}

export function complete(kind,name,env=process.env) {
  const {root,folder,remote} = location(kind,name,env);
  function selected() {
    if (kind === "reference") return inventory(folder);
    const list = JSON.parse(readFileSync(member(folder,".archive-files.json")));
    if (!Array.isArray(list)) throw Error("Expected a list of completed outputs");
    const files = Object.create(null);
    for (const file of list.sort()) {
      const path = member(folder,file);
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.nlink !== 1 || Object.hasOwn(files,file) ||
          /(^|[/. _-])(credentials?|tokens?|secrets?|passwords?)([/. _-]|$)/iu.test(file))
        throw Error("Unsafe job output: "+file);
      files[file] = fileDigest(path);
    }
    return files;
  }
  const files = selected();
  const executables = Object.keys(files).filter(n=>lstatSync(member(folder,n)).mode & 0o111);
  const manifest = {version:1,scope:kind,files,executables};
  validate(kind,folder,manifest);
  const bytes = JSON.stringify(manifest);
  const id = digest(bytes);
  using temp = mkdtempDisposableSync(join(root,".archive-"));
  const objects = join(temp.path,"objects");
  mkdirSync(objects);
  const expected = Object.create(null);
  for (const [file,hash] of Object.entries(files)) {
    if (expected[hash]) continue;
    copyFileSync(member(folder,file),join(objects,hash),constants.COPYFILE_FICLONE);
    expected[hash] = hash;
  }
  verify(objects,expected);
  if (JSON.stringify(selected()) !== JSON.stringify(files)) throw Error("Changed during archive: "+folder);
  transfer(["copy",objects,remote+"/objects","--immutable","--checksum","--no-traverse"]);
  transfer(["check",objects,remote+"/objects","--one-way"]);
  const receipt = join(temp.path,id+".json");
  writeFileSync(receipt,bytes,{mode:0o600});
  transfer(["copyto",receipt,remote+"/manifests/"+id+".json","--immutable","--checksum"]);
  const receipts = member(root,".receipts/"+kind);
  mkdirSync(receipts,{recursive:true,mode:0o700});
  renameSync(receipt,member(receipts,id+".json"));
  return id;
}

export function restore(kind,id,name,env=process.env) {
  if (!sha.test(id)) throw Error("Invalid archive digest");
  const {root,folder,remote} = location(kind,name,env);
  const fresh = () => {
    if (lstatSync(folder,{throwIfNoEntry:false})) throw Error("Destination exists: "+folder);
  };
  fresh();
  using temp = mkdtempDisposableSync(join(root,".restore-"));
  const receipt = join(temp.path,"manifest.json");
  transfer(["copyto",remote+"/manifests/"+id+".json",receipt]);
  const bytes = readFileSync(receipt);
  if (digest(bytes)!==id) throw Error("Changed manifest: "+id);
  const manifest = JSON.parse(bytes);
  const tree = join(temp.path,"tree");
  mkdirSync(tree,{mode:0o700});
  validate(kind,tree,manifest);
  const objects = join(temp.path,"objects");
  const list = join(temp.path,"list");
  const hashes = [...new Set(Object.values(manifest.files))];
  writeFileSync(list,hashes.join("\n")+"\n");
  transfer(["copy",remote+"/objects",objects,"--files-from-raw",list,"--no-traverse"]);
  verify(objects,Object.fromEntries(hashes.map(hash=>[hash,hash])));
  const executable = new Set(manifest.executables);
  for (const [file,hash] of Object.entries(manifest.files)) {
    const path = member(tree,file);
    mkdirSync(dirname(path),{recursive:true});
    copyFileSync(join(objects,hash),path,constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
    chmodSync(path,executable.has(file)?0o700:0o600);
  }
  verify(tree,manifest.files);
  fresh();
  renameSync(tree,folder);
  return folder;
}

if (import.meta.main) {
  const [action,kind,value,dest] = process.argv.slice(2);
  if (action==="complete" && process.argv.length===5) console.log(complete(kind,value));
  else if (action==="restore" && process.argv.length===6) console.log(restore(kind,value,dest));
  else throw Error("Use complete <job|reference> <folder> or restore <job|reference> <digest> <folder>");
}
