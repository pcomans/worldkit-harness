// [Build the world] Package, select or verify a local release without modifying a running session.
//   node tools/world-release.mjs pack <joined-build-directory> <store>
//   node tools/world-release.mjs publish <joined-build-directory> <store> <imported-game> <expected-channel-id|new>
//   node tools/world-release.mjs rollback <store> <target-id> <expected-channel-id>
//   node tools/world-release.mjs stage-player <game> <fresh-project> <https-channel-url>
//   node tools/world-release.mjs activate <store> <id>
//   node tools/world-release.mjs current <store>
//   node tools/world-release.mjs open <store> <fresh-session-directory>
import { cpSync, existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { digest, inventory, member, verify } from "../pipeline/lib/file-inventory.mjs";
import { readSubtree, readTile } from "../pipeline/lib/glb-read.mjs";
import { gridX } from "../pipeline/lib/quad-grid.mjs";
import { FORMAT_VERSION } from "../pipeline/lib/tiles3d-write.mjs";
import { OBJECT_LIBRARY_VERSION } from "../pipeline/lib/object-models.mjs";

import { inputKey } from "./main-build.mjs";

const json = path => JSON.parse(readFileSync(path));
const groups = ["player", "tiles"];

// Visit every implicit reference, including the two roots. A missing page
// or model must fail before a client can resolve the new active release.
export function validate(root, files, observer) {
  const read = name => readFileSync(join(root,"tiles",name));
  const ts = JSON.parse(read("tileset.json"));
  const player = join(root,"player");
  const version = readFileSync(join(player,"scripts/tiles3d/tree_source.gd"),"utf8").match(/^const FORMAT_VERSION := (\d+)$/mu);
  if (!files.player["project.godot"] || Number(version?.[1]) !== FORMAT_VERSION ||
      ts.metadata?.properties?.format_version !== FORMAT_VERSION) throw Error("Incompatible player and tileset");
  const project = readFileSync(join(player,"project.godot"),"utf8");
  const scene = project.match(/^run\/main_scene="res:\/\/(.+)"$/mu)?.[1];
  if (!scene || !files.player[scene]) throw Error("Missing player main scene");
  const target = process.platform === "darwin" && process.arch === "arm64" ? "macos.debug" :
    process.platform === "linux" && process.arch === "x64" ? "linux.debug.x86_64" : null;
  const extension = readFileSync(join(player,"addons/meshopt_decoder/meshopt_decoder.gdextension"),"utf8");
  const decoder = extension.split("\n").find(line => target && line.startsWith(target + " = "))?.match(/"res:\/\/(.+)"$/u)?.[1];
  if (!decoder || !files.player[decoder] || files.player[decoder] === digest("")) throw Error("Missing meshopt decoder for this host");
  const library = JSON.parse(read("library.json"));
  if (library.format !== "world-harness/object-library" || library.version !== OBJECT_LIBRARY_VERSION ||
      !library.kinds?.length) throw Error("Invalid library.json");
  const kinds = new Map();
  for (const kind of library.kinds) {
    if (!Number.isInteger(kind.index) || kinds.has(kind.index) || !Number.isFinite(kind.draw_m) ||
        !Array.isArray(kind.variants)) throw Error("Invalid kind index, draw_m or variants");
    kinds.set(kind.index,kind.variants);
    for (const [i,v] of kind.variants.entries()) {
      if (v.index !== i || !v.name || !(v.solid?.groups?.length || v.models?.length))
        throw Error("Invalid variant " + i);
      for (const [j,m] of (v.models ?? []).entries()) {
        const path = "trees/" + m.file;
        member(player,path);
        if (m.file !== v.name + "/" + j + ".glb" || !files.player[path] || files.player[path] !== m.sha256)
          throw Error("Wrong model: " + path);
      }
    }
  }
  let count = 0;
  function visit(side, base, x, y) {
    const path = `${side}/s/${base}/${x}/${y}.subtree`;
    const bytes = read(path);
    const page = readSubtree(bytes);
    observer?.page(path,bytes);
    for (let d = 0; d < 7 && base + d <= 18; d++) {
      const n = 2 ** d;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const L = base + d, ix = x*n+i, iy = y*n+j;
        if (!page.content(d,i,j)) {
          if (L >= 14 && page.available(d,i,j)) throw Error("Available tile without content");
          continue;
        }
        if (!page.available(d,i,j)) throw Error("Content in unavailable tile");
        const tile = readTile(read(`${side}/t/${L}/${ix}/${iy}.glb`), { L, x:gridX(side,L,ix), y:iy });
        for (const obj of tile.json.asset.extras?.objects ?? []) {
          const v = kinds.get(obj.kind)?.[obj.variant];
          if (!v || !(v.solid ? obj.model === 0 : v.models[obj.model]))
            throw Error("Unknown tile model " + JSON.stringify(obj));
        }
        observer?.tile(path,`${side}/t/${L}/${ix}/${iy}.glb`,tile.json,kinds);
        count++;
      }
    }
    if (page.childSubtrees()) {
      if (base >= 14) throw Error("Subtree exceeds grid");
      for (let i=0;i<128;i++) for (let j=0;j<128;j++)
        if (page.childSubtree(i,j)) visit(side, base+7, x*128+i, y*128+j);
    }
  }
  for (const [index, side] of ["w","e"].entries()) {
    const tile = ts.root.children[index];
    if (tile.content.uri !== side+"/t/{level}/{x}/{y}.glb" ||
        tile.implicitTiling.subtrees.uri !== side+"/s/{level}/{x}/{y}.subtree" ||
        tile.implicitTiling.subdivisionScheme !== "QUADTREE" ||
        tile.implicitTiling.availableLevels !== 19 ||
        tile.implicitTiling.subtreeLevels !== 7) throw Error("Unexpected tile templates");
    visit(side,0,0,0);
  }
  if (!count) throw Error("No tiles");

}

export function pack(directory, store) {
  const receipt = json(join(directory,"complete.json"));
  if (receipt.verdict !== "" || !receipt.release?.files || receipt.key !== basename(resolve(directory)) ||
      inputKey(receipt) !== receipt.key) throw Error("Expected a successful pinned joined build");
  const {harness,places:world,data,toolchain,flags,release:{assets,files,downloads}} = receipt;
  if (!downloads) throw Error("Missing acquisition receipt");
  return publish(join(directory,"out"), store, {harness,world,assets,downloads,dataDigest:data.sha256,toolchain,flags,files});
}

export function publish(build, store, provenance) {
  const {harness, world, assets, downloads, toolchain, flags} = provenance;
  if (![harness,world,assets].every(v => /^[a-f0-9]{40}$/u.test(v)) ||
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
    files[name] = provenance.files ? provenance.files[name] : inventory(src, name === "player" ? ".godot" : null);
    cpSync(src,dest,{recursive:true, filter:path => path !== join(src,".godot")});
    verify(dest,files[name]);
  }
  validate(root,files);
  const manifest = JSON.stringify({version:1,harness,world,assets,downloads,dataDigest:provenance.dataDigest,toolchain,flags,files})+"\n";
  const id = digest(manifest);
  writeFileSync(join(root,"release.json"),manifest);
  if (!existsSync(join(store,id))) renameSync(root,join(store,id));
  checked(store,id);
  return id;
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

export function activate(store,id) {
  const root = checked(store,id);
  using work = mkdtempDisposableSync(join(store,".activate-"));
  const temp = join(work.path,"current");
  writeFileSync(temp,id+"\n");
  renameSync(temp,join(store,"current"));
  return root;
}

export function current(store) {
  return checked(store, readFileSync(join(store,"current"),"utf8").trim());
}

export function openSession(store, directory) {
  const root = current(store);
  if (resolve(directory).startsWith(resolve(store)+"/")) throw Error("Keep sessions outside the store");
  mkdirSync(directory);
  const player = join(directory,"player");
  cpSync(join(root,"player"),player,{recursive:true});
  verify(player,json(join(root,"release.json")).files.player);
  return {player, tileset:join(root,"tiles/tileset.json")};
}

export function stagePlayer(game,directory,channel) {
  if (!/^https:\/\/[a-zA-Z0-9.-]+(?::[0-9]+)?\/(?:[A-Za-z0-9_-]+\/)*channels\/v1\.json$/u.test(channel))
    throw Error("Expected a public HTTPS channel URL without credentials");
  mkdirSync(directory);
  for (const path of ["main.tscn","materials.json","scripts","addons","shaders","textures/player","export_presets.cfg"]) {
    if (path==="export_presets.cfg" && !existsSync(join(game,path))) continue;
    cpSync(member(game,path),join(directory,path),{recursive:true});
  }
  const config = readFileSync(member(game,"project.godot"),"utf8");
  writeFileSync(join(directory,"project.godot"),config+'\n[worldkit]\nchannel="'+channel+'"\n');
}

if (import.meta.main) {
  const [action,a,b] = process.argv.slice(2);
  if (action === "pack") console.log(pack(a,b));
  else if (action === "rollback") {
    const {blobStore,rollback} = await import("./lib/world-host.mjs");
    console.log(await rollback(await blobStore("",join(a,".host-verified")),b,process.argv[5]));
  }
  else if (action === "publish") {
    const [project,expected] = process.argv.slice(5);
    if (!project || !/^(new|[a-f0-9]{64})$/u.test(expected)) throw Error("Expected imported game and current hosted release ID or new");
    const {blobStore,hostedPlan,upload} = await import("./lib/world-host.mjs");
    const plan = hostedPlan(checked(b,pack(a,b)),project,validate);
    console.log("Hosted release",plan.id,plan.objects.size,"objects");
    await upload(await blobStore("",join(b,".host-verified")),plan,expected);
  }
  else if (action === "stage-player") stagePlayer(a,b,process.argv[5]);
  else if (action === "activate") console.log(activate(a,b));
  else if (action === "current") console.log(current(a));
  else if (action === "open") console.log(JSON.stringify(openSession(a,b)));
  else throw Error("Expected pack, stage-player, publish, rollback, activate, open or current");
}
