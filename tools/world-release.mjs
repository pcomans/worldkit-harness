// [Build the world] Package, verify and publish a release, or go back to one.
//   node tools/world-release.mjs preview-id <joined-build-directory>
//   node tools/world-release.mjs pack <joined-build-directory> <store> [--preview=<id>]
//   node tools/world-release.mjs sign-meshes <joined-build-directory> <approval.json> <fresh-signed-directory> < private-key.pem
//   node tools/world-release.mjs publish <joined-build-directory> <store> <expected-channel-id|new> [--preview=<id> | --meshes=<signed-directory>]
//   node tools/world-release.mjs rollback <store> <target-id> <expected-channel-id>
//
// A packed release is a folder the player opens as it does a build's:
// `cargo run -- --world <store>/<id>` in player/.
import { cpSync, existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileDigest, digest, inventory, member, verify } from "../pipeline/lib/file-inventory.mjs";
import { readSubtree, readTile } from "../pipeline/lib/glb-read.mjs";
import { gridTile, uriIn } from "../pipeline/lib/quad-grid.mjs";
import { waterRecipe } from "../pipeline/lib/open-water.mjs";
import { FORMAT_VERSION, implicitRoot } from "../pipeline/lib/tiles3d-write.mjs";
import { validateVariant } from "../pipeline/lib/structure-models.mjs";
import { OBJECT_LIBRARY_VERSION } from "../pipeline/lib/object-models.mjs";
import { joinedKey } from "../pipeline/lib/join-blocks.mjs";
import { shipped } from "./world-assets.mjs";
import { buildResult } from "./compare-builds.mjs";
import { inputKey } from "./main-build.mjs";

const json = path => JSON.parse(readFileSync(path));
const groups = ["assets", "tiles"];

// Visit every implicit reference, from every root. A missing page
// or model must fail before a client can resolve the new active release.
export function validate(root, files, observer) {
  const read = name => readFileSync(join(root,"tiles",name));
  const ts = JSON.parse(read("tileset.json"));
  const assets = join(root,"assets");
  if (ts.metadata?.properties?.format_version !== FORMAT_VERSION) throw Error("Incompatible tileset");
  const library = JSON.parse(read("library.json"));
  if (library.format !== "world-harness/object-library" || library.version !== OBJECT_LIBRARY_VERSION ||
      !Array.isArray(library.kinds)) throw Error("Invalid library.json");
  const kinds = new Map();
  for (const kind of library.kinds) {
    if (!Number.isInteger(kind.index) || kinds.has(kind.index) || !Number.isFinite(kind.draw_m) ||
        !Array.isArray(kind.variants)) throw Error("Invalid kind index, draw_m or variants");
    kinds.set(kind.index,kind.variants);
    for (const [i,v] of kind.variants.entries()) {
      if (v.index !== i || !v.name || [v.solid?.groups?.length, v.models?.length, v.lods?.length].filter(Boolean).length !== 1)
        throw Error("Invalid variant " + i);
      if (v.lods) {
        validateVariant(v);
        for (const m of v.lods) {
          const path = "models/structures/" + m.file;
          member(assets,path);
          if (files.assets[path] !== m.sha256) throw Error("Wrong model: " + path);
        }
      }
      for (const [j,m] of (v.models ?? []).entries()) {
        const path = "trees/" + m.file;
        member(assets,path);
        if (m.file !== v.name + "/" + j + ".glb" || !files.assets[path] || files.assets[path] !== m.sha256)
          throw Error("Wrong model: " + path);
      }
    }
  }
  let count = 0;
  // One page of a root's tree, whose tile is on the grid at level `top`.
  function visit(root, top, base, x, y) {
    const path = uriIn(root,"s",base,x,y);
    const bytes = read(path);
    const page = readSubtree(bytes);
    observer?.page(path,bytes);
    for (let d = 0; d < 7 && top + base + d <= 18; d++) {
      const n = 2 ** d;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const L = top + base + d, ix = x*n+i, iy = y*n+j;
        if (!page.content(d,i,j)) {
          if (L >= 14 && page.available(d,i,j)) {
            waterRecipe(page,d,i,j,ts.metadata.properties);
            count++;
          }
          continue;
        }
        if (!page.available(d,i,j)) throw Error("Content in unavailable tile");
        const uri = uriIn(root,"t",base+d,ix,iy);
        const tile = readTile(read(uri), gridTile(root,base+d,ix,iy));
        for (const obj of tile.json.asset.extras?.objects ?? []) {
          const v = kinds.get(obj.kind)?.[obj.variant];
          if (!v || !(v.solid || v.lods ? obj.model === 0 : v.models[obj.model]))
            throw Error("Unknown tile model " + JSON.stringify(obj));
        }
        observer?.tile(path,uri,tile.json,kinds);
        count++;
      }
    }
    if (page.childSubtrees()) {
      if (top+base >= 14) throw Error("Subtree exceeds grid");
      for (let i=0;i<128;i++) for (let j=0;j<128;j++)
        if (page.childSubtree(i,j)) visit(root, top, base+7, x*128+i, y*128+j);
    }
  }
  const roots = ts.root.children.map(child => /^(.+)\/t\/\{level\}\/\{x\}\/\{y\}\.glb$/u.exec(child.content?.uri)?.[1]);
  if (roots[0] !== "w" || roots[1] !== "e" || new Set(roots).size !== roots.length) throw Error("Unexpected tile templates");
  for (const [index, root] of roots.entries()) {
    const { L, tile } = implicitRoot(root);
    if (JSON.stringify(ts.root.children[index]) !== JSON.stringify(tile)) throw Error("Unexpected tile templates");
    visit(root,L,0,0,0);
  }
  if (!count) throw Error("No tiles");

}

export function completed(directory) {
  const receipt = json(member(directory,"complete.json"));
  // Blocks joined as one world (join-blocks.mjs): its folder may have any name.
  if (receipt.joined) {
    if (joinedKey(receipt) !== receipt.key) throw Error("Changed joined world");
    return receipt;
  }
  if (receipt.key !== basename(resolve(directory)) || inputKey(receipt) !== receipt.key)
    throw Error("Wrong joined build identity");
  return receipt;
}

/** The pin of the assets a joined build was made with. A build that lacks a file it ships is refused. */
function shippedPin(directory, files) {
  const pin = json(member(directory,"places/assets.lock.json"));
  for (const [name,expected] of Object.entries(shipped(pin))) {
    const actual = files.assets[name];
    if (actual === undefined) throw Error(`Missing pinned asset out/assets/${name} from places/assets.lock.json`);
    if (actual !== expected) throw Error(`out/assets/${name}: expected ${expected} from places/assets.lock.json, got ${actual}`);
  }
  return pin;
}

// A completed geometry verdict is reviewable. A crash, partial selection,
// missing input pin or changed asset is never an early preview.
function previewCandidate(directory,receipt) {
  const {place,flags,verdict,data} = receipt;
  const log = readFileSync(member(directory,"build.out.log"),"utf8");
  if (!verdict || buildResult(1,log).verdict !== verdict)
    throw Error("Expected the same failure verdict in complete.json and build.out.log");
  if (verdict.includes("in the cells built") || flags.some(arg => arg.startsWith("--cells")))
    throw Error("A preview must cover the whole place. A --cells selection covers only part of it");
  if (!flags.includes("--grade")) throw Error("Preview requires --grade in complete.json");
  const source = member(directory,"places/"+place);
  const pin = json(member(source,"downloads.lock.json"));
  if (pin.sources !== fileDigest(member(source,"sources.json"))) throw Error("Changed sources.json");
  const acquired = inventory(join(source,"data"));
  const lines = Object.entries(acquired).map(([path,sha]) => path+"\t"+sha);
  if (!lines.length || lines.length !== data.files || digest(lines.join("\n")) !== data.sha256 ||
      Object.keys(pin.files).length !== lines.length || Object.keys(acquired).some(path=>pin.files[path]!==acquired[path]))
    throw Error("Changed preview acquisition");
  const files = {assets:inventory(member(directory,"out/assets")),tiles:inventory(member(directory,"out/tiles"))};
  const asset = shippedPin(directory,files);
  const needsPin = name => /^((trees|textures|models)\/.+\.(glb|png)$|streets\/)/u.test(name);
  if (!Object.keys(asset.files).length || Object.keys(files.assets).some(name => needsPin(name) && !Object.hasOwn(asset.files,name)))
    throw Error("Changed preview asset");
  const release = {assets:asset.commit,downloads:digest(JSON.stringify(pin)),files};
  if (receipt.previewInputs && JSON.stringify(receipt.previewInputs) !== JSON.stringify(release))
    throw Error("Changed preview since build completion");
  const id = digest(JSON.stringify({receipt,log:digest(log),asset,release}));
  return {release,preview:{id,verdict}};
}

export function previewId(directory) {
  const receipt = completed(directory);
  return receipt.joined ? receipt.key : previewCandidate(directory,receipt).preview.id;
}

// Each block's build checked its own data and assets, and the join that they
// were the same for all. The joined world's own files are checked as they are packed.
// updated: the commits its trees and landmarks are of, once they were updated (update-world.mjs).
// bareLand: what the land around it was made with (build-bare-land.mjs).
function packJoined(directory, store, option, {key,joined,updated,bareLand,harness,data,toolchain,flags,verdict,release}) {
  if (option !== (verdict ? "--preview="+key : undefined))
    throw Error(verdict ? "Not a successful world ("+verdict+"): give --preview="+key : "A successful world is no preview");
  const {assets,files,downloads} = release;
  return publish(directory, store, {harness,world:[...new Set(joined.map(({places}) => places))],assets,downloads,dataDigest:data.sha256,toolchain,flags,files,
    preview:verdict ? {id:key,verdict} : undefined,joined,updated,bareLand});
}

export function pack(directory, store, option) {
  const receipt = completed(directory);
  if (receipt.joined) return packJoined(directory,store,option,receipt);
  let {release} = receipt, preview;
  if (option !== undefined) {
    ({release,preview} = previewCandidate(directory,receipt));
    if (option !== "--preview="+preview.id) throw Error("Wrong or changed preview");
  } else if (receipt.verdict !== "" || !release?.files) throw Error("Expected a successful pinned joined build");
  else shippedPin(directory,release.files);
  const {harness,places:world,data,toolchain,flags} = receipt;
  const {assets,files,downloads} = release;
  if (!downloads) throw Error("Missing acquisition receipt");
  return publish(join(directory,"out"), store, {harness,world,assets,downloads,dataDigest:data.sha256,toolchain,flags,files,preview});
}

export function publish(build, store, provenance) {
  const {harness, world, assets, downloads, toolchain, flags} = provenance;
  if (![harness,world,assets].flat().every(v => /^[a-f0-9]{40}$/u.test(v)) ||
      !/^[a-f0-9]{64}$/u.test(downloads) || !toolchain?.node || !Array.isArray(flags))
    throw Error("Missing release provenance");
  if (resolve(store) === resolve(build) || resolve(store).startsWith(resolve(build)+"/"))
    throw Error("Keep release store outside the build");
  mkdirSync(store,{recursive:true});
  using work = mkdtempDisposableSync(join(store,".pack-"));
  const root = join(work.path,"bundle");
  mkdirSync(root);
  const files = {};
  for (const name of groups) {
    const src = join(build,name), dest = join(root,name);
    files[name] = provenance.files ? provenance.files[name] : inventory(src);
    cpSync(src,dest,{recursive:true});
    verify(dest,files[name]);
  }
  validate(root,files);
  const manifest = JSON.stringify({version:2,harness,world,assets,downloads,dataDigest:provenance.dataDigest,toolchain,flags,files,preview:provenance.preview,joined:provenance.joined,updated:provenance.updated,bareLand:provenance.bareLand})+"\n";
  const id = digest(manifest);
  writeFileSync(join(root,"release.json"),manifest);
  if (!existsSync(join(store,id))) renameSync(root,join(store,id));
  return checked(store,id);
}

function checked(store,id) {
  if (!/^[a-f0-9]{64}$/u.test(id)) throw Error("Invalid release id");
  const root = member(store,id);
  const bytes = readFileSync(member(root,"release.json"));
  if (digest(bytes)!==id) throw Error("Changed release manifest");
  const {files} = JSON.parse(bytes);
  for (const name of groups) verify(member(root,name), files[name]);
  return root;
}

if (import.meta.main) {
  const [action,a,b] = process.argv.slice(2);
  if (action === "preview-id") console.log(previewId(a));
  else if (action === "pack") console.log(basename(pack(a,b,process.argv[5])));
  else if (action === "rollback") {
    const {blobStore,rollback,worldFolder} = await import("./lib/world-host.mjs");
    console.log(await rollback(await blobStore(worldFolder(process.env.WK_WORLD_CHANNEL),join(a,".host-verified")),b,process.argv[5]));
  }
  else if (action === "sign-meshes") {
    if (process.argv.length!==6 || process.stdin.isTTY) throw Error("Expected joined build, approval, fresh directory and signing key on stdin");
    if (Object.keys(process.env).some(k=>/BLOB_READ_WRITE_TOKEN|VERCEL_OIDC_TOKEN|VERCEL_TOKEN/.test(k)))
      throw Error("The mesh signer must not receive upload credentials");
    const {createPrivateKey}=await import("node:crypto");
    const {signCapture}=await import("./lib/release-windows.mjs");
    signCapture(a,json(b),process.argv[5],createPrivateKey(readFileSync(0)));
  }
  else if (action === "publish") {
    const [expected,option,...extra] = process.argv.slice(5);
    if (extra.length || (option!==undefined && !/^--(preview|meshes)=.+$/.test(option)))
      throw Error("Expected either --preview=<id> or --meshes=<signed-directory>");
    const meshes=option?.startsWith("--meshes=") ? option.slice(9) : undefined;
    if (!/^(new|[a-f0-9]{64})$/u.test(expected)) throw Error("Expected current hosted release ID or new");
    const {blobStore,hostedPlan,upload,worldFolder} = await import("./lib/world-host.mjs");
    const folder = worldFolder(process.env.WK_WORLD_CHANNEL);
    using textures = mkdtempDisposableSync(join(tmpdir(),"worldkit-textures-"));
    const plan = hostedPlan(pack(a,b,meshes ? undefined : option),textures.path,validate);
    console.log("Hosted release",plan.id,plan.objects.size,"objects");
    const beforeActivation=meshes ?
      await (await import("./lib/release-windows.mjs")).prepareMeshUpload(a,meshes) : undefined;
    await upload(await blobStore(folder,join(b,".host-verified")),plan,expected,beforeActivation);
  }
  else throw Error("Expected preview-id, pack, sign-meshes, publish or rollback");
}
