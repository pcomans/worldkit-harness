// [Build the world] Builds one block of the world on a cloud machine, and goes on by itself where a lost machine stopped.
//
//   node tools/cloud-block.mjs "${WK_CLOUD_ARGS[@]}" --block=14/<x>/<y> --budget-min=<minutes> --to=<folder>
//   node tools/cloud-block.mjs "${WK_CLOUD_ARGS[@]}" --base
//   node tools/cloud-block.mjs "${WK_CLOUD_ARGS[@]}" --fetch -- --geofabrik <region id> --download --max-bytes <n> ...
//   node tools/cloud-block.mjs "${WK_CLOUD_ARGS[@]}" --measure [-- --inventory=<file> --reader=<name>]
//
// WK_CLOUD_ARGS (paths.local.sh): --scope=<Vercel team> --project=<Vercel
// project> --drive=<name of the base drive> --places=<checkout>
// --place=<folder in it>. The Vercel CLI must be signed in.
//
// Machines come and go; a drive stays. Everything a build saves is on its
// block's own drive, <base drive>-14-<x>-<y>: finished walls, roads and ground
// (WK_CACHE_ROOT) and the finished steps of the build itself (the store of
// main-build.mjs, which this runs there). Each block's drive begins as a copy
// of the base drive, which --base fills with the tools and the pinned data. It
// then checks the place's outline against its survey (pipeline/check-outline.mjs):
// give it again after an edit to the outline, before the blocks.
//
// --fetch runs tools/fetch_place.mjs, with the arguments after --, on a machine
// with the base drive, for the place as it is committed in <checkout>: the data
// goes from its source to the drive and never through this computer. What the
// fetch changed in the place's folder, its pins and sources, comes back to
// <checkout>. Blocks are built with it once it is on the places' main. Copies
// of the base drive made before lack it.
//
// --measure works the same way, on the data --fetch left there: it checks the
// outline as --base does, measures the
// place's roofs, roof shapes and bridge decks from its point cloud, as
// survey.json in its folder describes it, and lists its trees with the
// arguments after -- (docs/REFINING.md, Terrain and structures). An inventory
// is a file here, and is sent. Commit what a fetch changed before measuring.
//
// The build is of origin/main of the harness and of the places, as they are
// when the command is given, on every machine it takes. --harness=<commit>
// names another commit of the harness: after an edit to a building, the one
// the other blocks were built from. Given for every block with their --to, the
// command then builds those that hold the building: a block whose build is in
// --to and would come out the same is REUSED, and no machine is started. When a
// machine is lost, or its time is up, the next one takes the drive and goes
// on. The same command given again follows a build that was started. The
// finished build is copied to <folder>/<key>, for pipeline/join-blocks.mjs,
// and its machine is stopped. Drives are never deleted here.
//
// Every attempt leaves its trace in <folder>/traces/<machine>.log, also when
// its machine was lost: all the build wrote, its errors with their stacks, the
// machine's memory and disk every 10 s, and how it ended. That file is what was
// last seen from here; <machine>.left.log is what a lost machine left on the
// drive, read by the next one.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

import { cacheRoot } from "../pipeline/lib/shared-cache.mjs";
import { blockIn } from "./main-build.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const DRIVE = "/drive";
/** Where new base drives go: the region that has the GPU machines, which look at finished blocks. A copy stays in its base's region. */
const REGION = "iad1";
/** Machines in a row that may be lost with nothing more saved before a build is given up. */
const TRIES = 3;
const wait = (seconds) => new Promise((done) => setTimeout(done, seconds * 1000));
const say = (text) => console.log(`${new Date().toTimeString().slice(0, 8)} ${text}`);

/** The Vercel CLI for one team and project. */
export function cloud({ scope, project }) {
  const where = ["--scope", scope, "--project", project];
  const vercel = (args) => spawnSync("vercel", [...args, ...where], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] });
  const must = (what, args) => {
    const r = vercel(args);
    if (r.status !== 0) throw new Error(`${what}: ${(r.stderr || r.stdout || String(r.error)).trim()}`);
    return r.stdout;
  };
  const onMachine = (name, script, seconds = 0) => spawnSync("vercel", ["sandbox", "exec", ...where, name, "--", "bash", "-c", script], { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"], timeout: seconds * 1000 });
  const stop = (name) => must(`machine ${name} could not be stopped`, ["sandbox", "stop", name]);
  // A list holds 50 drives at most. Those whose names begin with this one come sorted, and it is the first.
  const drives = (name) => JSON.parse(must("the drives could not be listed", ["drives", "list", "--json", "--name-prefix", name, "--sort-order", "asc"])).drives;
  return {
    drive: (name) => drives(name).find((d) => d.name === name),
    /** Only for a name no drive has: one of another size is refused. */
    makeDrive: (name) => must(`drive ${name}`, ["drives", "get-or-create", name, "--region", REGION, "--max-size", "100GiB"]),
    forkDrive: (from, name) => must(`drive ${name}`, ["drives", "fork", from, name]),
    /** A new machine with `drive` mounted, for `minutes`, once ready(name) is done with it: its name; null when it was lost before that. */
    async machine(drive, minutes, ready) {
      const name = `${drive}-${Date.now().toString(36)}`;
      must(`machine ${name}`, ["sandbox", "create", "--name", name, "--architecture", "amd64", "--vcpus", "8", "--timeout", `${minutes}m`, "--region", this.drive(drive).region, "--non-persistent", "--mount", `${drive}:${DRIVE}`]);
      say(`machine ${name}`);
      try {
        await ready(name);
      } catch (e) {
        if ((await this.ask(name, "true")) === null) return null;
        stop(name);
        throw e;
      }
      return name;
    },
    stop,
    /** What `script` prints on the machine; null when it fails there or the machine is gone.
     * A machine that crashed may be listed as running and never answer. 90 s, as this computer may be the slow one:
     * at 30 s it gave up on machines that were well. */
    async ask(name, script) {
      for (let i = 0; i < 3; i += 1) {
        if (i) await wait(5); // the network between here and there may fail too
        const r = onMachine(name, script, 90);
        if (r.status === 0) return r.stdout;
      }
      return null;
    },
    run(name, what, script) {
      const r = onMachine(name, script);
      if (r.status !== 0) throw new Error(`${what} failed on ${name}: ${(r.stderr || r.stdout).trim()}`);
    },
    copy: (from, to) => must(`${from} could not be copied to ${to}`, ["sandbox", "copy", from, to]),
  };
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "pipe"] }).trim();

/** [name, repository, commit] of what is built: origin/main now, or the harness commit asked for. */
const mains = ({ places, harness }) => [["harness", ROOT, harness], ["places", places]].map(([name, repo, commit]) => {
  git("-C", repo, "fetch", "-q", "origin");
  return [name, repo, git("-C", repo, "rev-parse", "--verify", `${commit ?? "refs/remotes/origin/main"}^{commit}`)];
});

/** Sends the commits to build, the setup and the pinned data the
 * drive does not hold yet, and gets the machine ready. */
async function prepare(box, machine, commits, place) {
  using work = mkdtempDisposableSync(join(tmpdir(), "cloud-block-"));
  const sent = join(work.path, "sent");
  mkdirSync(sent);
  for (const [name, repo, commit] of commits) {
    const bare = join(sent, `${name}.git`);
    git("init", "-q", "--bare", "--initial-branch=main", bare);
    git("-C", bare, "fetch", "-q", "--depth", "1", `file://${git("-C", repo, "rev-parse", "--path-format=absolute", "--git-common-dir")}`, `${commit}:refs/heads/main`);
  }
  const pinned = (file) => git("-C", join(sent, "places.git"), "show", `main:${file}`);
  writeFileSync(join(sent, "requirements.txt"), `${git("-C", join(sent, "harness.git"), "show", "main:pipeline/walls/requirements.txt")}\n`);
  writeFileSync(join(sent, "cloud-machine.sh"), readFileSync(join(ROOT, "tools/lib/cloud-machine.sh")));
  const send = (from, files, into) => {
    const tar = join(work.path, "part.tar");
    writeFileSync(join(work.path, "files"), `${files.join("\n")}\n`);
    execFileSync("tar", ["-cf", tar, "-C", from, "-T", join(work.path, "files")], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
    box.copy(tar, `${machine}:/tmp/part.tar`);
    box.run(machine, `unpacking into ${into}`, [
      // Under its own name only once all of it is on the drive: a machine may be lost here.
      `set -e; rm -rf ${DRIVE}/arriving; mkdir -p ${DRIVE}/arriving ${into}`,
      `tar -xf /tmp/part.tar -C ${DRIVE}/arriving; rm /tmp/part.tar; sync`,
      `find ${DRIVE}/arriving -mindepth 1 -maxdepth 1 -exec mv -t ${into} {} +`,
    ].join("\n"));
  };
  box.run(machine, "making room for what is sent", `rm -rf ${DRIVE}/sent`);
  send(work.path, ["sent"], DRIVE);

  // The data by its content: only what this drive lacks.
  const objects = `${DRIVE}/cache/objects`;
  const wanted = new Set(Object.values(JSON.parse(pinned(`${place}/downloads.lock.json`)).files));
  // Compared there: 100 000 names took longer to come here than a machine has to answer.
  const told = await box.ask(machine, `set -o pipefail; mkdir -p ${objects} && git -C ${DRIVE}/sent/places.git show main:${place}/downloads.lock.json | grep -oE "[0-9a-f]{64}" | sort -u | comm -23 - <(ls ${objects} | sort)`);
  if (told === null) throw new Error(`${machine} did not say which of the place's files its drive lacks`);
  const lacking = told.split("\n").filter((hash) => wanted.has(hash));
  const nowhere = lacking.filter((hash) => !existsSync(join(cacheRoot(), "objects", hash)));
  if (nowhere.length) throw new Error(`${nowhere.length} of the place's pinned files are neither on the drive nor here (${nowhere[0]}): fetch them with --fetch, and build on a copy of the base drive made after that`);
  for (let i = 0, part = [], bytes = 0; i < lacking.length; i += 1) {
    part.push(lacking[i]);
    bytes += statSync(join(cacheRoot(), "objects", lacking[i])).size;
    if (bytes < 500e6 && i < lacking.length - 1) continue;
    send(join(cacheRoot(), "objects"), part, objects);
    say(`data sent: ${i + 1} of ${lacking.length} files`);
    [part, bytes] = [[], 0];
  }
  box.run(machine, "the setup", `bash ${DRIVE}/sent/cloud-machine.sh ${DRIVE} ${process.version} ${JSON.parse(pinned("assets.lock.json")).commit}`);
}

const ENV = `export HOME=${DRIVE} PATH=${DRIVE}/node/bin:${DRIVE}/env/bin:$PATH WK_CACHE_ROOT=${DRIVE}/cache WK_ASSETS=${DRIVE}/assets WK_MACHINE_LOCK=/tmp/machine.lock WK_SCRATCH=/tmp`;
const [SAID, WATCH, WHO, ASKED] = [`${DRIVE}/said`, `${DRIVE}/watch`, `${DRIVE}/machine`, "/tmp/asked"];
/** Prints what is known of the build on the drive. It is all on the drive, so that the next machine can still tell why the last one was lost. */
const TELL = [
  // The run's folder, <key>.<pid>, and once it is finished the build's, <key>.
  `run=$(ls -d ${DRIVE}/store/*.* 2>/dev/null || sed -n 's/^BUILT \\([^ ]*\\) .*/\\1/p' ${SAID})`,
  `echo "== errors"; cat $run/build.err.log 2>/dev/null`,
  `echo; echo "== output"; cat $run/build.out.log 2>/dev/null`,
  `echo; echo "== machine"; cat ${WATCH} 2>/dev/null`,
  // A log may end in the middle of a line.
  `echo; echo "saved $(ls -d ${DRIVE}/cache/solutions/* ${DRIVE}/store/checkpoints/*/* 2>/dev/null | wc -l)"; cat ${SAID} 2>/dev/null || true`,
].join("; ");
/** Writes a line about the machine every 10 s, and what was written so far to the drive. The kernel counts the processes it killed for want of memory. */
const WATCHING = `while true; do echo "$(date -u +%T) memory free $(awk '/^MemAvailable/ { print int($2 / 1024) }' /proc/meminfo) MB, killed for memory $(awk '/^oom_kill / { print $2 }' /proc/vmstat), drive free $(df -m --output=avail ${DRIVE} | tail -1 | tr -d ' ') MB, load $(cut -d' ' -f1 /proc/loadavg)"; sync; sleep 10; done`;
/** The lines that tell how far a build is. */
const PROGRESS = /^(step|checkpoint): |^(BUILT|REUSED|NOT COMPLETE|GOING ON|OVER BUDGET|REFUSED)/;

const quoted = (word) => `'${word.replaceAll("'", "'\\''")}'`;

/** Asks of the whole place, in minutes, what would refuse a block long after its machine started. */
const CHECK = (place) => `node pipeline/check-outline.mjs ${place}/place.json`;
/** What --fetch and --measure run on the machine, in the harness's folder. */
const FETCH = (place, given) => `node tools/fetch_place.mjs ${place}/place.json ${given}`;
/** The three read the same points and nothing of one another's. Each links the pinned data first, and two may not at the same moment. */
const MEASURE = (place, given) => [
  `${CHECK(place)} || exit 1`,
  `for what in decks heights roof-shapes; do node tools/machine-lock.mjs run --name=$what --budget-min=60 -- node pipeline/derive-$what.mjs ${place}/place.json ${place}/data/point-cloud --survey=${place}/survey.json & runs="$runs $!"; sleep 1; done`,
  "for run in $runs; do wait $run || exit 1; done",
  `node pipeline/derive-trees.mjs ${place}/place.json ${given}`,
].join("; ");

/** Runs --fetch or --measure (o.task) for the place at o.commit on a machine with the base drive, looking in every `every`
 * seconds, and brings what it changed in the place's folder back to o.places. The machine works by itself: when this
 * command ends, given again it follows. */
export async function workOnData(box, o, every = 60) {
  const place = `/tmp/places/${o.place}`;
  const args = JSON.stringify([o.task, o.commit, o.place, ...o.given]);
  let machine = box.drive(o.drive).currentSandboxName;
  const asked = machine && (await box.ask(machine, `cat ${ASKED} 2>/dev/null || true`));
  if (asked === null) throw new Error(`${machine} has the drive and does not answer: give the same command again, or stop it if it is lost`);
  if (asked) {
    if (asked.trim() !== args) throw new Error(`${machine} is at ${asked.trim()}, not ${args}: let it finish, or stop it`);
    say(`${machine} is at this: following it`);
  } else {
    if (machine) box.stop(machine);
    machine = await box.machine(o.drive, 120, (name) => prepare(box, name, o.commits, o.place));
    if (!machine) throw new Error("the machine was lost while it was set up: give the same command again");
    const given = o.given.map((arg) => {
      const [, file] = /^--inventory=(.+)$/.exec(arg) ?? [];
      if (!file) return quoted(arg);
      box.copy(resolve(file), `${machine}:/tmp/${basename(file)}`);
      return quoted(`--inventory=/tmp/${basename(file)}`);
    }).join(" ");
    // The data pinned so far is linked first: a fetch takes over what has not changed. What is new counts as changed.
    const work = `node --input-type=module -e 'import { ensureDownloads } from "./pipeline/lib/shared-cache.mjs"; ensureDownloads(process.argv[1])' ${place}/place.json && (${{ fetch: FETCH, measure: MEASURE }[o.task](place, given)}) && (cd /tmp/places && git add -A && git diff --cached --binary > ${DRIVE}/changed.patch) && sync; echo "exit $?"`;
    box.run(machine, `starting to ${o.task}`, `${ENV}; cd /tmp/harness; rm -rf ${DRIVE}/cache/.fetch-* ${DRIVE}/worked ${DRIVE}/changed.patch; echo ${quoted(args)} > ${ASKED}; nohup setsid bash -c ${quoted(work)} > ${DRIVE}/worked 2>&1 < /dev/null &`);
  }
  for (let last;;) {
    await wait(every);
    const text = await box.ask(machine, `cat ${DRIVE}/worked`);
    if (text === null) throw new Error(`${machine} does not answer: give the same command again, which follows it if it is still there`);
    const lines = text.trimEnd().split("\n"), code = /^exit (\d+)$/.exec(lines.at(-1))?.[1];
    if (code) lines.pop();
    if (lines.at(-1) !== last) say(last = lines.at(-1));
    if (!code) continue;
    if (code !== "0") {
      box.stop(machine);
      throw new Error(`the ${o.task} failed on ${machine}:\n${lines.join("\n")}`);
    }
    using work = mkdtempDisposableSync(join(tmpdir(), "cloud-data-"));
    const patch = join(work.path, "changed.patch");
    box.copy(`${machine}:${DRIVE}/changed.patch`, patch);
    if (statSync(patch).size) git("-C", o.places, "apply", patch);
    // Stopping the machine is what saves the drive for the copies to come.
    box.stop(machine);
    return;
  }
}

/** Builds block o.block with the machines of `box` (cloud), looking in every `every` seconds. */
export async function buildBlock(box, o, every = 60) {
  let { commits } = o;
  const drive = `${o.drive}-${o.block.replaceAll("/", "-")}`;
  if (!box.drive(o.drive)) throw new Error(`there is no base drive ${o.drive}: make it with --base`);
  if (!box.drive(drive)) {
    say(`drive ${drive}: a copy of ${o.drive}`);
    box.forkDrive(o.drive, drive);
  }
  const minutes = Number(o["budget-min"]);
  const seen = new Set();
  const traces = join(o.to, "traces");
  mkdirSync(traces, { recursive: true });
  const trace = (name) => join(traces, `${name}.log`);
  let saved = 0; // what the build has on the drive to go on from
  const args = [`--places=/tmp/places`, `--place=${o.place}`, `--data=/tmp/places/${o.place}/data`, `--store=${DRIVE}/store`, `--block=${o.block}`].join(" ");
  for (let lost = 0; lost < TRIES;) {
    let machine = box.drive(drive).currentSandboxName;
    const asked = machine && (await box.ask(machine, `cat ${ASKED}`));
    if (asked) {
      if (asked.trim() !== args) throw new Error(`${machine} is building this block with ${asked.trim()}, not ${args}: let it finish, or stop it`);
      say(`${machine} is building this block: following it`);
    } else {
      if (machine) box.stop(machine);
      machine = await box.machine(drive, minutes + 15, (name) => prepare(box, name, commits ??= mains(o), o.place));
      if (!machine) {
        lost += 1;
        say("the machine was lost while it was set up");
        continue;
      }
      // The drive is this machine's alone: a run folder there (<key>.<pid>) is a lost machine's. What it saved is in cache/ and checkpoints/.
      // Its last lines reached the drive and not us.
      const left = await box.ask(machine, `if ls -d ${DRIVE}/store/*.* > /dev/null 2>&1; then cat ${WHO}; ${TELL}; fi`);
      if (left === null) {
        lost += 1;
        say(`${machine} was lost before it started`);
        if (box.drive(drive).currentSandboxName === machine) box.stop(machine);
        continue;
      }
      const [last, ...told] = left.split("\n");
      if (last) writeFileSync(trace(`${last}.left`), told.join("\n"));
      box.run(machine, "starting the build", `${ENV}; cd /tmp/harness; rm -rf ${DRIVE}/store/*.*; echo ${machine} > ${WHO}; nohup setsid bash -c '${WATCHING.replaceAll("'", `'\\''`)}' > ${WATCH} 2>&1 < /dev/null & cd /tmp/harness; echo '${args}' > ${ASKED}; nohup setsid bash -c 'node tools/main-build.mjs "$@"; echo "exit $?"' build ${args} --budget-min=${minutes} > ${SAID} 2>&1 < /dev/null &`);
    }
    let now = saved;
    for (;;) {
      await wait(every);
      const text = await box.ask(machine, TELL);
      if (text === null) break;
      writeFileSync(trace(machine), text);
      now = Number(/^saved (\d+)$/m.exec(text)[1]);
      for (const line of text.split("\n").filter((l) => PROGRESS.test(l) && !seen.has(l))) {
        seen.add(line);
        say(line);
      }
      if (!/^exit \d+$/m.test(text)) continue;
      const key = /^(?:BUILT|REUSED) \S*\/([0-9a-f]{64})/m.exec(text)?.[1];
      if (key) {
        // The assets are the pinned store's, the same for every block: not sent.
        const tar = `/tmp/${key}.tar.gz`;
        box.run(machine, "packing the build", `tar -czf ${tar} --exclude=${key}/out/assets -C ${DRIVE}/store ${key}/complete.json ${key}/build.out.log ${key}/out`);
        mkdirSync(o.to, { recursive: true });
        using work = mkdtempDisposableSync(join(o.to, ".fetch-"));
        box.copy(`${machine}:${tar}`, join(work.path, "build.tar.gz"));
        execFileSync("tar", ["-xf", join(work.path, "build.tar.gz"), "-C", work.path]);
        if (!existsSync(join(o.to, key))) renameSync(join(work.path, key), join(o.to, key));
        // Why it fails its own checks: the build's last lines (pipeline/steps/build-result.mjs).
        const log = readFileSync(join(o.to, key, "build.out.log"), "utf8");
        const reasons = /^in the cells built: [1-9][^]*?(?=^elsewhere in the place)/m.exec(log);
        if (reasons) say(reasons[0].trimEnd());
      }
      box.stop(machine);
      if (!key) throw new Error(`block ${o.block} was not built (all it said: ${trace(machine)}):\n${text.slice(text.search(/^saved \d+$/m)).trim()}`);
      say(`block ${o.block}: ${join(o.to, key)}`);
      return;
    }
    lost = now > saved ? 0 : lost + 1;
    saved = now;
    say(`${machine} is gone: going on with another`);
    if (box.drive(drive).currentSandboxName === machine) box.stop(machine);
  }
  throw new Error(`block ${o.block}: ${TRIES} machines in a row were lost with nothing more saved`);
}

function usage(why) {
  console.error(`usage: node tools/cloud-block.mjs --scope=<team> --project=<project> --drive=<base drive> --places=<checkout> --place=<folder> [--harness=<commit>] (--base | --fetch -- <arguments of fetch_place.mjs> | --measure [-- <arguments of derive-trees.mjs>] | --block=14/<x>/<y> --budget-min=<minutes> --to=<folder>) (${why})`);
  process.exit(2);
}

async function main() {
  const o = {};
  const given = process.argv.slice(2), end = given.indexOf("--");
  if (end >= 0) o.given = given.splice(end).slice(1);
  for (const arg of given) {
    const [, name, value] = /^--(base|fetch|measure|(?:scope|project|drive|places|place|harness|block|budget-min|to)(?==))(?:=(.+))?$/.exec(arg) ?? usage(`unknown or empty argument ${arg}`);
    o[name] = value ?? true;
  }
  o.task = o.fetch ? "fetch" : o.measure && "measure";
  for (const name of ["scope", "project", "drive", "places", "place", ...(o.base || o.task ? [] : ["block", "budget-min", "to"])]) if (!o[name]) usage(`no --${name}`);
  if (o.given ? !o.task : o.fetch) usage("--fetch takes the arguments of fetch_place.mjs after --, --measure those of derive-trees.mjs, and nothing else does");
  o.given ??= [];
  if (!o.base && !o.task && !(Number(o["budget-min"]) > 0)) usage("--budget-min is how long the build should take, in minutes");
  o.places = resolve(o.places);
  const box = cloud(o);
  try {
    if (o.task) {
      // What comes back is for the checkout, so the work is on its commit.
      const edits = git("-C", o.places, "status", "--porcelain", "--", o.place);
      if (edits) throw new Error(`${o.places} has edits that are not committed, and the ${o.task} is for its commit:\n${edits}`);
      o.commits = mains(o);
      o.commit = o.commits[1][2] = git("-C", o.places, "rev-parse", "HEAD");
      say(`${o.task} for ${o.place} at ${o.commit}`);
      if (!box.drive(o.drive)) box.makeDrive(o.drive);
      await workOnData(box, o);
      say(`base drive ${o.drive} is ready`);
    } else if (o.base) {
      if (!box.drive(o.drive)) box.makeDrive(o.drive);
      const left = box.drive(o.drive).currentSandboxName;
      if (left) box.stop(left);
      const machine = await box.machine(o.drive, 60, (name) => prepare(box, name, mains(o), o.place));
      if (!machine) throw new Error("the machine was lost: give the same command again, and it goes on");
      try {
        box.run(machine, "the check of the outline", `${ENV}; cd /tmp/harness; ${CHECK(`/tmp/places/${o.place}`)}`);
      } catch (e) {
        box.stop(machine);
        throw e;
      }
      // Stopping the machine is what saves the drive for the copies to come.
      box.stop(machine);
      say(`base drive ${o.drive} is ready`);
    } else {
      o.to = resolve(o.to);
      o.commits = mains(o);
      const [harness, places] = o.commits.map(([, , commit]) => commit);
      const done = blockIn(o.to, { harness, repo: o.places, places, place: o.place, block: o.block });
      if (done) say(`REUSED ${done}: nothing block ${o.block} is built from has changed`);
      else await buildBlock(box, o);
    }
  } catch (e) {
    console.error(`REFUSED: ${e.message}`);
    process.exitCode = 1;
  }
}

if (import.meta.main) await main();
