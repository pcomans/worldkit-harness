# The player in Safari and on an iPhone

What is different there, how to find out what is wrong, and what misled us.
Written after a day (2026-12-23) that took the Bevy player from dying 20 s
into every load to playing for minutes on end. Unless an entry says
otherwise it was **measured** on an iPhone 17 Pro with iOS 27.2, with Bevy
0.20.1 and wgpu 30, by the author of the change. The marks are those of
[LEARNINGS.md](LEARNINGS.md). iPads, other iPhones and Android: not tried.

## What matters most

1. A page has **2,048 MB for everything**, graphics included. Past it iOS
   ends the page; the page hears nothing. The *peak* counts, not where it
   settles.
2. What you no longer use is still counted until the browser collects it.
   Anything made anew each frame, or handed over and forgotten, is a leak in
   practice. Destroy it, or do not make it.
3. Safari does nothing else while it builds a large drawing program: 1 to 2 s
   each on the phone. Their number and the sameness of their text decide how
   loading and play feel.
4. The Mac's Safari shows most of this and is far easier to look into. The
   limit, the kills and the speed exist only on the phone.
5. One good run proves nothing. Repeat, compare peaks, and check from a
   picture that the run did what you think it did.

## How memory is counted

- **Kill line.** `memorystatus: com.apple.WebKit.WebContent [pid] exceeded
  mem limit: ActiveHard 2048 MB (fatal)`, from the kernel. Safari then loads
  the page once more, and after a second death says "A problem repeatedly
  occurred".
- **Graphics count against the page**, 400 MB for 400 MB, for textures and
  for buffers that were written. An empty buffer, and program memory nobody
  has written to, hardly count at all.
- **The program costs several bytes for each of its own.** A build of 65 MB
  took about 200 MB more than one of 44 MB. Hence `opt-level = "s"`, fat LTO
  and one codegen unit in `[profile.web]`. Desktop Chrome pays about 8 % more
  program time a frame for it (two noisy runs each).
- **Growing the program's memory needs it twice.** Where Safari checks each
  access itself, `Memory::grow` makes a new block, copies everything, then
  lets go of the old one [read in WebKit's source]. With 320 MB in use one
  late growth showed as a peak of 1,729 MB. The player takes 896 MB in one
  piece first ([work.rs](../player/src/work.rs)). It took 448 MB until one
  tile outgrew that late in every load. WebAssembly never gives memory back.
- **A page can start with the memory of the one before it.** Safari opens a
  page in the process of the last one of the same site. A new player began
  with 1,363 MB of the old one and was ended 20 s later. `pagehide` frees the
  graphics, not the program's memory. Served with
  `Cross-Origin-Opener-Policy: same-origin` it began in a new process at 8 MB
  each of five times and never passed 1,473 MB. This is a setting of the host, so test with
  a local server that sends it too, and check it at every address the page
  answers to: on Vercel `/play/:path*` leaves out `/play/`, and `/play(/.*)?`
  does not. A reload in place stays in the process even so.

## The graphics process fills by itself

Found on 2026-12-26 with iOS 27.3.1. The player avoids it by binding textures
themselves, through our [`wgpu`](BEVY.md). That build has not been watched
for long on an iPhone yet.

Safari keeps its graphics in a process of its own (`com.apple.WebKit.GPU`),
and that one can end too. The page then has no graphics, and
`requestAdapter` gives null until the page is loaded anew.

- **Every view remembers every encoder that used it.** Safari writes the
  number of each command encoder into each `GPUTextureView` it used, also
  through a bind group, and does not clear it while the view lives:
  [WebKit bug 329399](https://bugs.webkit.org/show_bug.cgi?id=329399). It was
  mended in WebKit on 2026-11-04; none of the Safari release branches we read
  on 2026-12-26 had that. With the phone's settings the player used about 220
  textures and 17 encoders a frame [counted in WebKit on a Mac].
- **It grows in jumps, so deaths look like chance.** The lists double when
  half full, all at about the same moment, and each jump is twice the last.
  Standing still is enough. When they come depends on the frame rate and on
  how many textures are in use.
- **Binding the texture itself avoids it.** `createBindGroup` takes a
  `GPUTexture` in place of a view of all of it, and Safari clears those lists.
  Browsers take it from Safari 26.2, Chrome 140 and Firefox 142; older ones
  throw [from their sources and release notes, not tried].
- **A Mac cannot show whether it is mended.** Safari 27.2 there leaks for
  textures as well: 586 MB against 583 MB in the same test.
- **It is not the size of the world.** A limit on tiles would not stop it.

| On the iPhone | Bound through views | Textures bound themselves |
|---|---|---|
| 2,048 textures of 4 by 4 pixels, one small page | past 3,279 MB; device lost after some 70 s | 70 MB throughout |
| The player, standing still for just over 6 minutes, one run each | 280 MB, climbing to 463, then a jump to 622 MB | 241 MB at the end |

The right column of the player is the live build with the swap made in the
page, not yet our own build. The page's process stood still at about 1,500 MB
in both. A second run without the swap jumped after some 7 and 14 minutes and
had reached 722 MB after about 24, still alive. That a death in play comes from this is
**likely, not proven**: an earlier page with our counting script in it was
last seen at 2,411 MB of graphics and lost its graphics seconds later.

## What filled it, and what helped

| What | How it was found | What was done |
|---|---|---|
| Five light cluster buffers made anew for every frame, 15 MB a second | 2,300 buffers without a name grew to 4,900 in 70 s; `createBuffer` counted by call stack | `bevy_pbr` pinned to 0.20.1 with bevyengine/bevy#25869: buffers stay at 355 MB |
| Mesh blocks outgrown and left behind, more than were in use | blocks counted by label | one larger block size ([graphics.rs](../player/src/graphics.rs)) |
| Dropped buffers and textures that the browser had not collected yet: up to 520 of 1,098 MB of buffers | the same flight over the city in Chrome on a Mac, with and without `destroy()` on the last drop; not measured on an iPhone yet | `wgpu` pinned to a branch that destroys them ([BEVY.md](BEVY.md)): 585 MB of buffers at most where it was 898 and 1,098 |
| 4 MB of Bevy's books for every block of meshes, whatever its size: 285 MB for 68 blocks | `heap` on the native player | `bevy_render` pinned with books for 8,192 meshes a block, so that blocks can be small: 304 MB of meshes where it was 387 |
| One landmark tile of 1.2 million corners: a worker grew to 431 MB, sent 119 MB, and the player unpacked that again | each job's time and memory reported by the worker; the same load without that tile peaked 250 to 370 MB lower | packed in the worker, handed over in pieces of 1 MB that are freed as they are read ([work.rs](../player/src/work.rs)), each corner of a solid once ([tile.rs](../player/src/tile.rs)) |
| Street maps and tree pictures, uncompressed | counted by format | BC1, BC3, and BC5 in two layers ([mips.rs](../player/src/mips.rs)): 256 MB of textures where it was 370 |
| Idle workers, each with the memory it once needed | number of workers alive | let go after 2 s |
| 400 MB of buffers that page and workers had both finished with | `heap` on a page stopped at its peak | `buffer.transfer(0)` frees one at once |
| One shore of rock armour, 450 MB | every mesh over 4 MB named as it is made | shared corners, packed numbers, a coarser ball by touch |
| Large textures | counted by format and size | largest level left out by touch: of what the player unpacks in [mips.rs](../player/src/mips.rs), of building surfaces when the world is [published](PUBLISHING.md) |
| Every size of every tree species: a world with 53 species in 160 models ended the page while it loaded, before anyone moved | the same player held the world before it, which had fewer | by touch the middle size of a species stands for all, scaled ([props.rs](../player/src/props.rs)): 1,659 to 1,860 MB at most over four loads on the iPhone |
| Positions and texture coordinates with every digit | buffers counted: 520 MB of 1,586 on the iPhone | packed, 28 bytes a corner where it was 36 ([tile.rs](../player/src/tile.rs)): on a Mac 434 MB of buffers where it was 539, and 1,356 MB at most where it was 1,444; not measured on an iPhone yet |
| Main-memory copies of models already uploaded | reading what Bevy keeps | dropped after upload |

Bevy does not return the memory of a place that is left, so the largest
place visited decides, not the sum or the average. Most of this helped the
desktop too: about 350 MB less at the stone shore.

With all of this, on 2026-12-24: 1,257 to 1,321 MB at most over four first
loads, 1,406 MB over eight places, and 1,529 MB over six reloads in one tab,
sampled every 3 s. iOS itself noted 1,657 MB for a moment in five minutes of
walking, driving and flying: samples miss the short peaks.
The player before it peaked between 1,600 and 1,976 MB on the same phone.

**Arriving somewhere dense is the worst case**, by driving off while the city
still loads or by teleport. On 2026-12-27 jumps between places downtown ended
the page within a second of arriving: it held 1,700 to 1,800 MB, and several
large tiles were unpacked at once on top of that. One building of 547,000
triangles, drawn and solid from the same mesh, took a worker to 154 MB and more
before, and came over as 96 MB. What helped:

- **Solids of more than 30,000 triangles are simplified** in the worker, to
  within about 5 cm ([tile.rs](../player/src/tile.rs)): 108,000 are left of
  those 547,000. A triangle of collision takes some 90 bytes for as long as its
  tile is near, and four buildings held 60 % of all of them downtown. It has to
  be done one primitive at a time: the simplifier takes 130 bytes a triangle
  while it works, and at first that undid the gain.
- **Two workers by touch in place of three** ([workers.js](../player/web/workers.js)):
  each needs 60 to 80 MB for an ordinary large tile. This had not helped while
  one tile alone made the peak. The cover lifts about 1 s later.

Five jumps in a row then held four times out of four, at 1,814 to 1,909 MB at
most. **Twelve in a row did not**: one of two runs ended on the tenth jump. The
player before ended twice within 80 s of the same twelve. With three workers, or
with solids simplified whole, runs of five still ended.

So it is still too close to the limit. What is left at such a moment is mostly
what stays: some 820 MB of meshes and textures, and 440 MB that the program has
used once, which does not grow from jump to jump. The drawn half of that
building, 1.2 million corners, is for the building's model to lose.

**The program's peak while it loads.** Counted on a Mac on 2026-12-27, in
one run of the same twelve jumps, with an allocator that adds up what is in use:

| | Held | In use |
|---|---|---|
| The program's own memory | 449 MB | 217 to 346 MB once loaded |
| Mesh blocks | 440 to 455 MB | 360 to 390 MB |

The program goes from 170 to 427 MB in about 4 s, just as the world first
shows, and gives most of it back soon after. The page keeps the peak all the
same: a program's memory never shrinks. Without that peak the page would hold
100 to 150 MB less for good, with nothing drawn coarser. What asks for it is not
known yet. To find out, let the allocator note the stack of one allocation in
every 256 KB (`new Error().stack`, in a build that keeps its function names).

What did not help: giving a large tile the workers to itself (one run of three
still ended on the tenth jump), letting the place one left go at once instead of
after 1 s, and simplifying ordinary solids too. Coarser tiles would save some 40 MB, since a
phone starts coarse, and a nearer horizon under 30 MB: both worked out from the
tiles' files, not tried on the phone.

## Phone memory budget

The browser player by touch budgets assets, jobs and uploads. None measures the page's
physical footprint. Measure the margin on the device.

- [Streaming](../player/src/memory.rs) budgets 620 MiB for mesh blocks and
  image assets together. The blocks include unused space. Images count their
  format, mip levels, layers and samples, without driver padding. This includes
  shared models such as trees. A peak of Rust allocations above 350 MiB reduces
  the graphics allowance by the excess for the rest of the session. The initial
  896 MiB reservation does not count. Allocator fragmentation, drawing targets
  outside the image assets, code and browser overhead still need room.
- Each tile loading reserves one 4 MiB mesh block until the renderer can count
  it. This is an estimate. When a further block would not fit, stop admitting
  optional tiles, release unused ones and reduce refinement in steps. Keep
  coverage and the 200 m collision radius even if necessary assets alone
  exceed the budget. A parent must be ready before it replaces its children.
  Restore detail one step at a time with 64 MiB free and no tiles loading.
- [Workers](../player/web/workers.js) reserve at most 200 MiB together on a
  phone. A job reserves 64 MiB plus 24 times its input for tiles or 12 times
  for other jobs, through receipt on the main thread. These are estimates
  from the old loading traces, not bounds on the output of a compressed file.
  An input over 5⅔ MiB for a tile or 11⅓ MiB otherwise fails with its size.
  This means even a retry cannot load it. The input waiting in a
  queue and idle workers are outside this reservation. Models and pictures
  have separate limits from before download through preparation so models
  waiting for the opening cannot block the ground.
- On both web and Mac, the player checks the catalogue before fetching a
  [model](STRUCTURE_MODELS.md). It reports files over 10 MiB and skips
  them. The next affordable level covers the missing close-up range.
- The player drops the Rust input as soon as it has made the worker's copy.
  A cancelled request releases its queue entry, or keeps its reservation until
  a worker already running has finished. A tile left behind still counts
  against the phone's request limit while it has a loading handle.

Run `node --test player/web/workers.test.mjs` and the player memory tests.
For a device comparison pin the same release, verify the actual route from
pictures, and compare cold loads and repeated jumps in multiple orders.
Check for failed assets, delayed trees, loss of ground, and time to the first
playable frame alongside the peak and the page's fate.

### Device measurements

On 2026-12-27, one iPhone 17 Pro on iOS 27.3.1, web release builds served
over HTTPS with a test harness. Each run opened Safari afresh. The harness
selected places through the Teleport menu and captured the canvas at each
stop. The page peak is the largest sampled WebContent footprint, in MiB.
The heap peak counts live Rust allocations in the main WASM instance,
read from the running program's counters. Workers have their own heaps.

| World | Player and route | First view (s) | Page peak | Page at end | Heap peak |
|---|---|---:|---:|---:|---:|
| af12ac35 | #340, twelve jumps | 8.6 | 1,820 | 1,706 | unknown |
| af12ac35 | Budget, same order | 7.5 | 1,678 | 1,489 | unknown |
| af12ac35 | Budget, reverse order | 15.5 | 1,640 | 1,564 | 340 |
| 8637fd14 | Budget, twelve jumps | 15.4 | 1,653 | 1,510 | 344 |
| 8637fd14 | Budget, three more seconds at each stop | 14.7 | 1,557 | 1,486 | 348 |
| 8637fd14 | Budget, sixty jumps alternating the two orders | 14.8 | 1,754 | 1,569 | 358 |

All six runs finished. The first comparison is one pair only. Caches and
connection speeds varied. There is no matched iPhone heap measurement for
the old player. On arrival at a dense place the coarse tile can stay longer.
At one stop the ground still showed grass and the building was white after
two seconds. At five seconds the pavement, trees and facade were there.

### Uploads and mesh blocks on touch browsers

The phone measurements above predate this change. Bevy's mesh allocator
writes the data before `RenderAssetBytesPerFrame` checks it. Instead,
[upload.rs](../player/src/upload.rs) moves new render-only meshes and images
into one queue immediately after extraction. Each render frame takes up to
8 MiB in order. A larger asset goes alone. An unused or superseded entry
leaves the queue before any more uploads. Updates to live assets, shared
main-world assets, render targets, padding and other drawing work are outside
this allowance. A browser animation frame can include several render frames.

Waiting bytes count toward the resident budget. While a whole frame's worth
is waiting, further worker results stay outside the main heap under the worker
budget. A tile waits for its meshes before it stands. Street paint waits for
all its maps and the atlas before the tile can replace its parent.
A structure keeps its current level until every mesh of the replacement
has been submitted. A loaded GLB can still have meshes in the queue for
several frames. Showing it early can leave parts permanently invisible.

Keep the 4 MiB blocks. Give vertex or index data of at least 512 KiB its
own buffer so a departing mesh leaves no large hole. Bevy checks the padded
size to choose a block but maps a dedicated buffer at the exact length.
WebGPU requires a [multiple of four bytes](https://www.w3.org/TR/webgpu/#dom-gpudevice-createbuffer)
for that. Widen an odd number of 16-bit indices only when going into such a buffer.

One comparison in Mac WebKit with touch settings on 2026-12-27. Twelve
teleports per run, world `8637fd14`. Same instrumented build for all three.
Sample the allocator every 30 frames after 15 seconds. Subtract vertex count
times stride and index count times index size from allocated bytes. This
remainder includes metadata, alignment and empty space. Values in MiB.

| With pacing | Median remainder | Peak remainder | Final blocks for 325 MiB of data | Peak Rust heap |
|---|---:|---:|---:|---:|
| 4 MiB blocks | 97 | 185 | 415 | 345 |
| 2 MiB blocks | 73 | 156 | 400 | 362 |
| 4 MiB blocks, dedicated from 512 KiB | 58.5 | 115 | 379 | 332 |

The last setting used 192 buffers at the end instead of 102. The peak for
mesh blocks alone was 431 MiB against 427 with ordinary 4 MiB blocks. Fitting
more detail can spend the savings. Measure Safari's separate GPU process on
the device before drawing conclusions about its peak.

## How long it takes to show the world

Seconds until the loading cover lifts, on an iPhone 17 Pro over Wi-Fi, from a
local server through a tunnel (2026-12-24):

| | Before | After |
|---|---|---|
| First visit ever: files and drawing programs from nothing | 76, 77 | 57, 58 |
| Files from nothing, drawing programs known | 51 to 56 | 33, 35 |
| Repeat visit | 32, 32, 36 | 13, 18, 19 |

- **What is far must not share the line with what is near.** All files were
  asked for at once, and HTTP/2 gave each a little: the street map under the
  player's feet came after 42 s, between surfaces for the other end of the
  city. Now, at the start, the player asks for nothing beyond 100 m until what is
  nearer stands ([stream.rs](../player/src/stream.rs)).
- **The cover waits for the near only.** It used to wait for every tile to the
  horizon. Since 2026-12-24 [opening.rs](../player/src/opening.rs) says when it
  lifts, on every platform: it also waits for ground under the player's feet.
  The table is from before that.
- **The trees around the start come with the street.** They used to be asked for
  only once the cover lifted, and stood in the workers' queue behind the ground of
  the whole view: with every file in the browser's cache, a square full of trees
  still stood empty for 5 to 7 s on a Mac. Since 2026-12-29 they go ahead and the
  cover waits for them.
- **The ground goes before all other trees** in the workers' queue too. A few large
  trees held it up for 3 s.
- **Ask the page what it waits for.** Several plausible causes were not it:
  faster workers (vector instructions and `opt-level = 3` in the picture and
  mesh crates took a fifth off their work and nothing off the wait), more
  tiles at once, a larger share of each frame for loading. Each was measured
  after it was built. A line a second with the tiles still missing, by level
  and state, showed the cause at once: 174 blocks of horizon counted as near.
- **One lost file must not hold up the rest.** The first version waited for
  every near tile, so one that was missing kept the horizon and all trees away
  for good. And one dropped request looks to a page like a refusal, after which
  it asked for nothing for 30 s; now it asks again after 0.5, 1, 2 and 4 s
  first, as the native player does. Test with a file missing and with the
  connection cut for a few seconds, not only with everything in order.
- **Runs differ by up to 5 s** on the same build. Take several, in turns.
- **What is left of a first visit is mostly drawing programs.** 17 variants of
  Bevy's surface shader were built before the cover lifted, about 2 s each,
  and the page does nothing else meanwhile, not even take in a file. The
  trees' own variant is built after it: one stop of about 3 s, that first time.
- What is left of a repeat visit: about 5 s until the program knows its
  release, about 3 s to unpack the 12 ground pictures before the first tile
  can be laid, then the near tiles, the largest of which alone takes 3 s.
- Serve the player's own files from a local server under the real site's
  caching rule, or a repeat visit measures the server. Compare builds under
  the same rule.

## Drawing programs

- **There is no shipping compiled ones.** WebGPU takes text, and every phone
  builds it. What can be done: fewer variants, steady text, and building
  behind the loading cover ([index.html](../player/web/index.html)).
- **Safari keeps what it has built by the text.** wesl 0.6.0 joined a
  shader's parts in the order of a hash map, so 44 of 69 texts differed at
  each start: 26 s of standing still, every time. With the order fixed
  (pinned in [Cargo.toml](../player/Cargo.toml)) the second start took 0.3 s.
  Two runs on a Mac had compared equal: compare on the machine that shows the
  fault.
- **One at a time.** Asked for twenty at once, Safari did nothing else for
  30 s and gave up on what was waiting. The page builds them one after
  another with a frame between. Chrome does better with several.
- **Not the compute programs in the background.** Bevy runs some of those
  once only; skipped, what they would have copied is missing for good.
- **A variant can hide in one flag.** The driven car had no visibility range
  and the parked ones had: another shader, 2.3 s of standing still on getting
  in. With the same range the longest frame is 27 ms.
- **The prepass is dear.** TAA, SSAO and contact shadows need it, and it
  accounted for up to 20 of 52 programs. By touch the camera uses FXAA instead
  ([look.rs](../player/src/look.rs)). Films share that code: when the camera
  was split for the phone, films lost their anti-aliasing and only a review
  noticed.

## Safari's own ways

- WGSL in Safari has no `texture_and_sampler_let`, which Bevy's materials
  use. The page rewrites the text until bevyengine/bevy#26780 is in our Bevy.
- `window.open` works only during the click. Bevy acts a frame later, so the
  page offers the refused address as a link.
- `import("./player.js")` is resolved beside the page's address, not its
  `<base>`. Give the full address.
- WebGPU needs a secure context: a phone cannot use a plain `http://` address
  of your Mac. Put HTTPS in front of the local server, with a certificate the
  phone trusts: a tunnel service that issues one is the quick way.
- An iPhone 17 Pro lists `texture-compression-bc` beside ETC2 and ASTC, so
  the desktop's textures work there as they are.
- Workers load the same module as the page and have no `window` or
  `matchMedia`. Ask on the page and pass the answer along.
- For a moment after a page that filled the graphics is left,
  `requestAdapter` can return null; the page asks again for 5 s. Seen before
  the header was in use; whether it still happens is **not known**.
- About one load in a hundred ends at some 700 MB with nothing about memory
  in the log. Two crash reports name Safari's own compiler
  (`CalleeGroup::installOptimizedCallee` in `BBQPlan::work`). Safari loads
  again and it runs. Read the crash report before blaming memory.

## Finding out what is wrong

### Ask the phone why the page died

Over a cable, with the phone unlocked and in developer mode
(`pymobiledevice3`, run with `uvx`; none of these needed root):

- `syslog live`: filter for `exceeded mem`, `memory pressure`,
  `phys_footprint`, `Dirty memory per VM tag` (what fills the page, by kind)
  and `termination reported by launchd` (`(1, 7, 9)` was the memory kill). An end with `domain:jetsam(1)` need not be the
  page you test: old background tabs are ended too. Match the pid.
- `developer dvt sysmon process single -f name=com.apple.WebKit.WebContent
  -k name -k pid -k physFootprint`: the real figure, one sample a call, about
  3 s each. The most useful number of all: run it in a loop beside every test.
  Measure `com.apple.WebKit.GPU` as well: it can fill while the page stands
  still. The library's `Sysmontap` gives both once a second over one
  connection, and works over Wi-Fi. `devicectl` and it can cut each other off.
- `crash ls` and `crash pull`: the crash reports.
- `syslog collect`: the past, as a `.logarchive` for `/usr/bin/log show`. In
  zsh plain `log` is another command and prints nothing.

`xcrun devicectl device process launch --device <id> --payload-url <address>
com.apple.mobilesafari` opens a page, and `xcrun devicectl device capture
screenshot --device <id> --destination shot.png` takes a picture. They need
full Xcode (`DEVELOPER_DIR`). Open `about:blank` first and wait 2 s, so that
each load starts afresh. An `xctrace` recording of all
processes works, but takes minutes to save and gigabytes in `$TMPDIR`.

### Let the page report to the Mac while it lives

After the death it is too late. A small script put before the player by a
local server, sending a line of JSON a few times a second with
`fetch(…, { keepalive: true })`, gave nearly every answer:

- Wrap `createBuffer`, `createTexture`, their `destroy`, `createShaderModule`
  and `create…Pipeline`. Keep counts and MB by label with digits removed, and
  use a `FinalizationRegistry` for what is collected rather than destroyed.
- For the one that grows, group `new Error().stack` by its WebAssembly
  frames. A build with names (without `--remove-name-section`) makes them
  readable.
- Send the size of the program's memory, frame times, stalls over 400 ms with
  the calls they were spent in, console output, errors, `device.lost`, a
  random id for each load, and whether the loading cover is up.
- To act as a **first visit**, change a digit deep in a constant such as pi in
  every shader, anew for each load. Clearing Safari's data is slower and takes
  the owner's data with it.
- To **try a fix before building it**, fake it in the page: half-size
  textures, a header, memory taken early. This settled several questions in a
  minute each.

### Drive it, and look

- Nothing sends real touches to Safari over the cable. Send `PointerEvent`s
  to the canvas and take orders from a small file the page polls. winit reads
  `getCoalescedEvents()` and `offsetX`/`offsetY`, which a made-up event lacks:
  define them. Without that a drag looks sent and does nothing.
- Better still, Debug, Demo: the player walks, runs, drives and flies through
  the listed places by itself, natively as well.
- Send the player's position too. One "surviving" tour had never left its
  first place; flat memory was the clue.
- Test four things apart, because each failed when the others passed: a long
  stay, travel between heavy places, leaving and coming back, and a first
  visit.
- It is somebody's phone. Say what it is about to do, keep it busy, hand it
  back while something builds, and keep its screenshots private: they show
  notifications.

### Look inside on a Mac

- **A Mac is good for comparing two builds, not for the limit.** A
  `WKWebView` in a small window, told that it is played by touch, runs
  Safari's engine with the phone's settings, and `proc_pid_rusage` gives the
  memory of its page and graphics processes. It needs some 275 MB less than the
  iPhone for the same view, and nothing ends it at 2,048 MB. The iOS Simulator
  does not run the player.
- Safari on a Mac: `footprint <pid>` for the kinds, `heap <pid>` for who holds
  what, `sample <pid>` during a freeze. New page processes are those that were
  not there before you opened the page. Stop the page at its peak first.
- The program's own memory is easier to read natively: the same code, with
  symbols. Fixes for it help both.

### Build fast while searching

`CARGO_PROFILE_WEB_LTO=off CARGO_PROFILE_WEB_CODEGEN_UNITS=16
CARGO_PROFILE_WEB_INCREMENTAL=true` with a target folder of its own builds
again in about 23 s instead of 13 minutes. Set `WK_WORLD_CHANNEL` and
`WK_PLACES` as for a release: without them the page stops at its first step. The program is larger, so a run
that survives is good news and a death may be the build's own. Judge memory on
the full build. Keep a folder for each build, so that an old one can be run
beside the new one.

## What misled us

- **One run that held.** The first fix passed the first order of jumps and died
  twice in the next. Try several orders, several times.
- **Guessing by size.** Cliffs, trees, grass and textures were each blamed for
  deaths that came from buffers made every frame and from the stones of one
  shore. Name who makes the memory before changing anything.
- **The world's size.** After the first fixes the page settled at 1,600 MB
  and died now and then. A limit on tiles looked like the answer. Tiles in use
  never took more than 166 MB: the rest was made while handling them.
- **One good load.** The same page ended at 1,427 MB once and was killed an
  hour later. Load five times before and after, and compare the peaks.
- **Our own counting.** With the script that wraps the graphics calls the page
  crept from 1,779 to 1,975 MB after a flight; in a run without it, standing
  still from the start, it stayed level. Before blaming the player, measure from outside with nothing of ours in the page.
- **Two tests at once.** They fight over the phone and both results are
  worthless. One at a time.
- **The test's own marks.** Our script emptied the page whenever it was
  hidden, and a query named like one of the player's options stopped the
  player. Suspect the harness when a fault is new and strange.
- **Old binaries.** A build that never ran left the last program in place, and
  it was nearly tested as the new one. Check the time of the file, or its hash.
- **The published files are another build.** Crates taken from Git put this
  machine's paths into the program until [build.sh](../player/web/build.sh)
  renamed those too. Before publishing: `strings program-*/player_bg.wasm | grep -c
  /Users/` must say 0.
