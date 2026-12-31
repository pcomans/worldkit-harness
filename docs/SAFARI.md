# Improving 3D memory performance in Safari

A city that fit on an iPhone could still kill its tab on arrival at the
next street. The old street was visible, workers were unpacking the new one,
and the renderer was copying the result. In a separate test the camera
never moved. WebContent stayed near 1,500 MB while the GPU process grew
from 280 to 622 MB in just over six minutes.

**Find the process that grew, the event that made it grow, and the point at
which the bytes could first have been released.** Those three observations
distinguish a large scene from an expensive transition and from a leak.

The examples come from WorldKit, a streaming Bevy player using Rust,
WebAssembly and WebGPU. The [budgets](#phone-memory-budget) describe the
player. The [device measurements](#device-measurements) describe particular
runs. We saw iOS kill WebContent at 2,048 MB on our test phone. Establish
the threshold again for the hardware and OS you support.

[Diagnose a symptom](#what-matters-most) · [Set a budget](#choosing-a-budget-for-another-renderer) · [Profile a phone](#ask-the-phone-why-the-page-died) · [Compare builds](#drive-it-and-look)

## What matters most

| Symptom | First comparison | What would change the diagnosis |
|---|---|---|
| Safari reloads or reports a repeated problem | Match the tab's WebContent PID to the [termination log](#ask-the-phone-why-the-page-died). | A different tab was killed, or the crash report names the compiler. |
| Drawing stops while the page lives | Record `device.lost` and graph the [GPU process](#the-graphics-process-fills-by-itself) against submitted frames at a fixed camera. | Growth with constant live resource counts points to retention inside the graphics stack. |
| Death on arrival, then a low steady footprint on successful runs | Visit the destination directly, then from another heavy scene. Align [worker and upload activity](#phone-memory-budget) with both peaks. | A high peak even on direct entry warrants isolating the largest single job. |
| Each visit leaves a higher floor | Repeat A → B → A after queues drain. Compare live allocations, heap capacity and occupied versus allocated GPU bytes. | A plateau at the largest scene suggests reusable capacity. A new step on every identical lap warrants tracing owners. |
| A model never sharpens or loses parts | Follow one file from catalogue to request, decode, upload and [first complete draw](#when-a-model-is-missing). | A rejected file, a queued mesh and a pending pipeline need different fixes. |
| Settings changes kill a stationary tab | [Reach the same settings by two routes](#when-changing-graphics-settings-fills-the-page). | Stable live textures can hide the cost of repeated allocations. |
| A fresh tab succeeds and re-entry fails | Compare the PID and initial footprint across navigation, reload and a fresh process. | The previous page may have spent the headroom before the first request. |
| Long freeze with stable memory | Correlate frames with [pipeline creation](#drawing-programs), network waits and main-thread decode. | An empty request queue during a compiler stall can look like a slow server. |

## How memory is counted

Record these on **one timeline**. Adding independent maxima invents a peak
that may never have occurred. Adding the two process footprints can also
double-count graphics attributed to the page.

- **OS footprint.** Sample `physFootprint` for WebContent and the GPU
  process separately. On the tested phone, writing 400 MB of graphics data
  charged roughly 400 MB to the page. Untouched buffers and reserved address
  space cost little. A sample is a lower bound on the peak.
- **WASM.** Plot linear memory capacity (`memory.buffer.byteLength`) and
  live allocator bytes for the main instance and each worker separately.
  Freeing an allocation makes it reusable. Linear memory stays at its high
  water mark for the life of the instance. Growth on WebKit's copying path
  can briefly require both blocks.
- **Graphics.** Count buffer capacity, occupied ranges and textures by
  format, dimensions, array layers, mip levels and sample count. For block
  compression round each mip up to whole blocks. Include render targets,
  staging and alignment when reconciling with the OS. Track creation and
  destruction rates alongside live totals.
- **Work in flight.** For each job record input bytes, scratch peak, result
  bytes, queue time and the frame that consumed it. A worker can have
  finished while its output still waits on the main thread. Count old and
  replacement levels during that overlap.

In one Mac trace the program held 449 MB while only 217–346 MB was live
after loading. In roughly four seconds around first display live allocations
rose from 170 to 427 MB, then fell. A heap snapshot taken afterwards misses
the allocations that set the floor. Sample allocation stacks **during the
rise** and group by call site and lifetime. In a separate phone test with
320 MB in use, a late WASM growth coincided with a 1,729 MB page peak.

### Choosing a budget for another renderer

Start with the smallest complete scene you need for play. Measure its
settled footprint, then the largest **additional** footprint during a
transition from it. Repeat from several starting points. Keep each
baseline paired with its transition. The largest baseline and the largest
increase may be on different routes.

Vary one cost at a time. Hold the draw list fixed and reduce concurrent
decodes. Then hold concurrency fixed and reduce resident detail. A peak
that follows the first change points to overlap. A high floor that follows
the second points to residency. If neither moves, try a fixed scene with
no streaming and check for per-frame creation or process reuse.

Choose the highest detail that leaves room for the measured transitions,
variation between runs and peaks your sampler misses. Test the policy with
adaptive detail enabled again. Record the detail the player actually chose.
A feedback loop can spend a saving as soon as you make it.

## Phone memory budget

WorldKit applies the following policy to [coarse-pointer browsers](../player/src/touch.rs).
The file limit also applies on desktop and native. The limits overlap and use
different units of work. They cannot be summed into an estimate of the page.

| Boundary | Policy | What it buys |
|---|---|---|
| [Catalogue](../player/src/props.rs) | 10 MiB per model GLB, checked before fetch | Skip an unaffordable level without spending bandwidth on retries. |
| [Tile selection](../player/src/stream.rs) | Up to 16 tiles in flight at startup, then 8. Charge 4 MiB per loading tile. | Departed requests still count until released. Keep ground coverage and collision within 200 m even under pressure. |
| [Fetch through preparation](../player/src/mips.rs) | Separate pools of 3 models and 4 pictures. The simplest building files bypass these slots. | A burst of tree requests cannot take the slots needed for ground pictures. |
| [Worker admission](../player/web/workers.js) | Up to 2 workers sharing 200 MiB of estimated charges | Limit concurrent expansion and retain the charge until the result is consumed or safely discarded. |
| [Main thread](../player/src/pace.rs) | Start loading work within a 6 ms share per frame. The last piece can overrun. | Stop taking results while a frame's worth of uploads is queued. |
| [GPU uploads](../player/src/upload.rs) | 8 MiB per render frame for new render-only meshes and images. A larger asset goes alone. | Spread bursts across frames while retaining the old drawable level. |
| [Resident assets](../player/src/memory.rs) | 620 MiB for allocated mesh blocks, image assets, queued uploads and the main Rust heap peak above 350 MiB | Reduce optional detail as the scene fills. Unused space in blocks counts. |

For example, a 390 MiB main heap peak leaves 580 MiB for the other resident
charges for the rest of that session. Four loading tiles reserve another
16 MiB of that allowance. When another block would exceed it, stop admitting
optional tiles and reduce refinement in steps. Keep the children until their
parent can draw. Restore one step after at least two seconds since the last
change, with more than 64 MiB free and no tiles loading.

[The main instance](../player/src/work.rs) reserves and releases an 896 MiB
allocation early to avoid a late copy. Our earlier 448 MiB reservation
was outgrown during loading. Reserving capacity leaves pages untouched
until used and still allows later growth. Code size also matters. In one comparison a 65 MB program cost
about 200 MB more in memory than a 44 MB one. Use the [web release
profile](../player/Cargo.toml) for final measurements.

### Size the queue by the work it can retain

WorldKit estimates a tile at `64 MiB + 24 × input bytes` and other jobs at
`64 MiB + 12 × input bytes`. A 4 MiB tile and a 2 MiB model cost 160 and
88 MiB. Either can run alone. Together they exceed 200 MiB even with a
worker free. Above 5⅔ MiB for a tile or 11⅓ MiB for another job, waiting
cannot help. These coefficients came from traces. Recheck them after
changing compression, content or the decoder.

Follow ownership across the handoff. Drop the Rust input after making the
worker's copy, transfer buffers, consume the result in 1 MiB pieces and
release each piece as it is read. Cancel queued work immediately. A cancelled
running job still owns its charge until it replies. Waiting inputs and idle
heaps sit outside that estimate. A [worker](../player/web/worker.js) over
48 MiB of linear memory retires after its job. Others retire after two idle
seconds.

This distinction mattered with a tile of 1.2 million corners. A worker grew
to 431 MB and returned 119 MB for the player to unpack again. Omitting just
that tile reduced the peak by 250–370 MB. Packing in the worker and sharing
collision vertices removed copies. Reducing concurrency alone had failed
while a single job could produce the peak.

### Uploads and mesh blocks on touch browsers

Bevy's mesh allocator writes before `RenderAssetBytesPerFrame` checks the
size. Queue immediately after extraction, before that write. Discard unused
or superseded entries before spending the frame's allowance. Updates to
live assets, shared CPU assets, driver padding and render targets fall
outside this queue. A browser animation frame can contain several render
frames.

[Mesh allocation](../player/src/graphics.rs) uses 4 MiB blocks. Vertex or
index data at a padded size of at least 512 KiB gets its own buffer so that
eviction leaves no large hole. Bevy maps the exact length of a dedicated
buffer. WebGPU requires a [multiple of four bytes when mapped at creation](https://www.w3.org/TR/webgpu/#dom-gpudevice-createbuffer).
Widen odd counts of 16-bit indices at that boundary.

On 2026-12-27 we ran twelve teleports per setting on world `8637fd14` in
Mac WebKit with touch settings. Every 30 frames after 15 seconds we subtracted
vertex and index payload from allocated mesh bytes. The remainder includes
metadata, alignment and empty space. All columns after the first are MiB.

| With pacing | Median remainder | Peak remainder | Final blocks for 325 MiB of data | Peak Rust heap |
|---|---:|---:|---:|---:|
| 4 MiB blocks | 97 | 185 | 415 | 345 |
| 2 MiB blocks | 73 | 156 | 400 | 362 |
| 4 MiB blocks, dedicated from 512 KiB | 58.5 | 115 | 379 | 332 |

The last setting cut the final allocation by 36 MiB but **raised the mesh
peak from 427 to 431 MiB** and used 192 buffers instead of 102 at the end.
A lower steady cost can let the streamer admit more detail. Compare the
same visible content and measure the GPU process separately before claiming
a peak reduction.

## When a model is missing

Trace the same model hash through the catalogue, network, worker, upload
queue and draw. A picture at the final camera is especially useful here.
We found two independent ways to lose detail at the same building.

**The file cannot enter the worker.** A 14.8 MiB close-up crossed the
11⅓ MiB single-job limit. Retrying a successful download could never
change that. WorldKit now checks the declared GLB size before requesting
it on both web and Mac. A skipped close-up is logged and the next
affordable level covers its range. A test with a deliberately oversized
entry fetched the next level once and never requested the rejected file.
A transient download failure still gets retries.

**The file arrived but only some meshes could draw.** In touch-mode WebKit
a loaded building could lose windows or part of an awning permanently.
Changing index width did not cure it. A two-part fixture reproduced the
early swap by submitting just one mesh. It tests the handover rule. The
visual check was separate.

[Structure selection](../player/src/structures.rs) now distinguishes three
states that are easy to collapse into a single “loaded” flag.

1. A landmark with nothing visible can show its simplest level while the
   desired one loads. If a level is already visible, keep it.
2. On touch, wait for every required mesh to be submitted. Shared
   facade kits stay resident across tile changes.
   Their placements can need additional meshes after the source GLB loads.
   The first skyline file can unblock thousands of placements. Initial
   skyline assembly is limited to 40 per frame on touch.
3. For an ordinary model replacing another level, let the new geometry
   trigger pipeline creation before retiring the old level. Require five
   consecutive frames without missing programs. A submitted mesh alone
   cannot establish that a draw will succeed.

### What compression saved

For the v12 migration (world `dc11c5b7`) we numbered vertices by first use,
used 16-bit indices where possible and packed the views with
[meshopt](../tools/lib/pack-structure.mjs). We decoded all 500 structure
GLBs from 125 variants with the JavaScript and Rust decoders. Comparing
attributes in **triangle corner order** allowed vertex numbering to change
while detecting changes in winding, UV seams or normals. Embedded image
bytes also matched.

| Release snapshot | Before | After |
|---|---:|---:|
| Total GLB bytes across all levels | 1,270,375,520 | 580,218,532 |
| Files over 10 MiB | 30 | 0 |
| One close-up, 217,868 triangles | 15,604,340 B | 7,953,416 B |

That 54% reduction is in stored bytes across the catalogue. A player fetches
a subset. For the same close-up, the [model report](../tools/lib/model_budget.py)
estimated 24.93 MiB decoded and 15.31 MiB of GPU payload. A small transfer
can still expand into a large job.

```sh
"$WK_PYTHON" -B tools/lib/model_budget.py path/to/model.glb
```

Only GLB size is a budget. Use the other numbers to decide where to look.
Decoded bytes include geometry and RGBA mip chains. GPU bytes assume block
compression for colour textures. Measure transient copies, generated geometry,
allocator slack and driver costs separately. The optional rounding of normals
and UVs [before packing](STRUCTURE_MODELS.md#what-crosses-the-network) needs
its own visual check. The lossless comparison above applies to the migration.

We opened the published v12 world in Mac WebKit with touch settings and
verified the close-up. Two desktop WebKit comparisons in opposite orders
gave median frame times of 32 and 35 ms on v11, 37 and 32 ms on v12.
The 95th percentiles were 37 and 41 ms versus 60 and 66 ms. This is a
reason to profile loading stalls. Two pairs with different load times
cannot isolate the cost of the decoder or establish a phone memory gain.

## When changing graphics settings fills the page

Hold the camera still and reach the same settings by two routes. Start
at full resolution with shadows and reflections off. Then try turning
reflections on and off, cycling shadow quality through High, moving the
sun, and stepping through 50%, 67%, 75% and 100% resolution several times.
Record the physical canvas size, how long each setting was held, and
whether each step captured a frame. A readback can itself cost memory.
Check which settings persisted across reloads.

On an iPhone with a 1,206 × 2,142 canvas, the second route ended WebContent
at its 2,048 MiB limit. The GPU process survived. During the last sweep
the WASM capacity and mesh buffers barely moved. Counting **which textures
survived** explained why turning effects off failed to restore the original
footprint.

- Reflections had switched building materials to deferred rendering.
  Removing the effect left the depth and surface passes running at each
  new resolution. Switch the camera, existing materials and the defaults
  for incoming buildings together. Keep depth where other effects use it.
- At full resolution the world camera draws the menus. Disabling the
  second camera left its render targets alive. Despawning it releases them.
  Below full size the world camera fills the image before use, so it
  needs no blank image uploaded from WASM.
- With shadows off, the renderer still allocated one layer for the
  directional light binding. At 2,048 pixels square that was 16 MiB.
  A small placeholder works. Another run ended while switching
  to High. Desktop High uses four 4,096-square layers (256 MiB).
  Touch High keeps the four depth ranges with 2,048-square layers
  (64 MiB). Shadows can look softer on touch devices. Bevy rounds an
  intermediate size of 3,072 up to 4,096.

**Track what the renderer releases and what iOS still charges to the
page.** With shadows and reflections off at 100%, releasing unused targets
cut the settled texture footprint from 366 to 274 MiB. Yet each sweep
through the same resolutions raised WebContent's footprint even as live
texture bytes returned to the same level. Reusing a matching target avoids
another allocation while Safari may still be accounting for the old one.

### What made the difference on the phone

On 2026-12-30 we replayed the sequence above in iPhone Safari 27.3.1.
Each row is one run. Each build includes the previous row's changes.
A sweep is one pass through all four resolutions with both effects off.

| Build | Full replay |
|---|---|
| Original player | iOS killed WebContent on sweep 2. |
| Release unused render targets | iOS killed WebContent on sweep 4. |
| Also reuse camera targets | iOS killed WebContent while switching to High shadows, before the sweeps. |
| Also reduce touch High from 256 to 64 MiB | All four sweeps completed. WebContent peaked at 1,655 MiB and settled at 1,471 MiB before leaving the page. |

The reuse experiment also completed **12 resolution-only sweeps** with a
1,639 MiB peak. That narrower test missed the shadow allocation. Keep the
full sequence as a regression test, including the order of changes.

The kernel recorded the 2,048 MiB limit in all three failures. On High,
the last sample before the kill was just 1,569 MiB. Check the termination
log even when the sampled peak looks safe.
The shared GPU process briefly reached 775 MiB and recovered in the final
run. That run leaves the separate GPU loss during travel unexplained.

For rapid resizing, [reuse recently released camera targets](../player/web/targets.js)
on touch Safari. This deliberately keeps some textures alive. Reuse is safe
here because wgpu releases them after submission, the same queue orders the
next draws, and the camera overwrites their contents. Check those assumptions
again if changing renderers. The idle set holds at most 120 MiB and each
entry expires after 11 seconds. Measure the peak while cycling and the
settled footprint after expiry. Never generalize this to asset textures
or assume a call to `destroy()` returns physical memory synchronously.

## The graphics process fills by itself

On iOS 27.3.1 the camera could stand still, with no new content, while
`com.apple.WebKit.GPU` grew in jumps. A page that lost graphics could
then get a null adapter until reload. The useful experiment was to remove
the city altogether.

[WebKit bug 329399](https://bugs.webkit.org/show_bug.cgi?id=329399) describes
a long-lived `GPUTextureView` retaining an ID for each command encoder
that used it, including through bind groups. Many lists grew together.
We counted about 220 textures and 17 encoders per frame in Mac WebKit
with phone settings. Plotting bytes against frames helps explain why the
time to a jump varies with frame rate.

| iPhone test on 2026-12-26 | Bound through views | Bound as whole textures |
|---|---|---|
| Small page, 2,048 textures of 4 × 4 pixels | Over 3,279 MB, device lost after about 70 s | 70 MB throughout |
| Stationary player for just over six minutes, one run each | 280 → 463 → 622 MB | 241 MB at the end |

WebContent stayed near 1,500 MB in both player runs. Another run through
views jumped after roughly 7 and 14 minutes and was still alive at 722 MB
after 24 minutes. An earlier instrumented session lost graphics shortly
after reaching 2,411 MB. The small page demonstrates the mechanism. We
could not attribute every loss in play to it.

The player comparison substituted whole textures in the page. Our
[wgpu patch](BEVY.md) implements the workaround when the binding needs
the entire texture. Preserve explicit views for subresources. Upstream
fixed the bug, but the Safari release branches examined on 2026-12-26
lacked the fix. Before removing the workaround, repeat both tests on the
Safari builds people use. Mac Safari 27.2 grew on both paths, 586 MB
versus 583 MB. It could not validate the phone fix.

## What filled it, and what helped

These are separate experiments from December 2026. The savings overlap.
Start with whichever signal appears in the failing trace.

| Signal | How we isolated it | Change and result |
|---|---|---|
| Unnamed buffers rose from 2,300 to 4,900 in 70 s | Group `createBuffer` calls by stack. Five new light cluster buffers per frame cost 15 MB/s. | Reuse them. The [Bevy patch](BEVY.md) held buffers at 355 MB. |
| Unreachable buffers remained allocated | Compare identical flights with explicit destruction on final release. Up to 520 of 1,098 MB awaited collection. | With the wgpu change, peak buffers were 585 MB against 898 and 1,098 MB in Mac Chrome. |
| Small mesh blocks made the CPU heap larger | Native `heap` showed about 4 MB of bookkeeping per block, 285 MB across 68 blocks. | Size the metadata for 8,192 meshes per block. Smaller blocks became viable. |
| Large typed arrays lived beyond consumption | Pause at the peak. We found 400 MB of buffers both sides had finished with. | Transfer ownership, release consumed chunks with `buffer.transfer(0)` and discard CPU copies of render-only meshes. |
| Texture payload dominated | Group by format and mip. Check the device's advertised compression features. | [Block compression](../player/src/mips.rs) brought 370 MB down to 256 MB. On touch we also omit the largest mip for selected textures. |
| Tree count looked ordinary, unique model count did not | A world with 53 species and 160 models died before movement. | [Share one middle size per species](../player/src/props.rs) on touch and scale instances. Four phone loads peaked at 1,659–1,860 MB. |
| Mesh bytes tracked vertex count | Label large meshes and inspect stride and duplicated corners. A single stretch of rocks cost 450 MB. | Share vertices and pack attributes. A [tile vertex](../player/src/tile.rs) went from 36 to 28 bytes. Mac buffers fell from 539 to 434 MB. |

### Texture size at the point of use

A 2,048 × 2,048 RGBA8 image is 16 MiB at level zero and about 21.33 MiB
with a full mip chain, regardless of PNG size. Starting one mip lower
leaves about 5.33 MiB. BC1 at the original resolution takes about 2.67 MiB
with mips, if its colour and alpha representation suit the material.
If the renderer uploads the largest level and merely samples a smaller
one, the allocation stays. Check the descriptor and the decode peak.
WorldKit can omit the largest level during [preparation](../player/src/mips.rs)
or [publication](PUBLISHING.md). Only the latter also saves the transfer.

### Collision can cost more than the picture

On a dense route, four buildings accounted for 60% of downtown collision
triangles. Each triangle cost about 90 bytes while nearby. One building
had 547,000 triangles. [Simplifying collision](../player/src/tile.rs)
above 30,000 triangles to about 5 cm tolerance left 108,000. The simplifier
itself used about 130 bytes per triangle, so processing one primitive at
a time was essential to reducing the peak.

With two workers and this change, four five-jump phone runs survived at
1,814–1,909 MB. One of two twelve-jump runs still died on jump ten. Giving
a large tile exclusive use of the workers, evicting the previous location
immediately and simplifying ordinary solids also failed to solve it.
The next useful experiment was to bound what stayed resident.

## Device measurements

The original measurements used an iPhone 17 Pro, iOS 27.2, Bevy 0.20.1 and
wgpu 30 unless specified. Keep the original MB labels where the tools
reported MB. The budget tables use MiB.

On 2026-12-24 four fresh loads peaked at 1,257–1,321 MB, eight places at
1,406 MB and six same-tab reloads at 1,529 MB. Samples were three seconds
apart. In five minutes of mixed travel iOS recorded a moment at 1,657 MB.
The preceding player reached 1,600–1,976 MB on the same phone.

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

All six finished. The first pair is the only matched before/after page
comparison. The old heap peak is unknown. Caches and network conditions
varied. The lower peak came with a visible tradeoff at one stop. At two
seconds the ground showed grass and the building was white. At five seconds
the pavement, trees and facade had arrived.

These phone runs **predate upload pacing, dedicated mesh buffers and the
packed model migration**. Treat them as evidence for the streaming policy.
A current device baseline requires another run.

## How long it takes to show the world

A lower peak can mean the player deferred work. Time the first controllable
frame **and** the first complete nearby view. Log which assets are still
pending when the cover lifts.

WorldKit starts with nearby tiles using a 100 m test on their parent.
[The opening](../player/src/opening.rs) waits for ground, nearby trees
and visible street facades missing their first close levels. It looks for
five steady frames of street and pipeline readiness, with a timeout.
Distant levels and detail swaps can finish later. Browser work for the
horizon waits for the opening street. The [worker queue](../player/web/workers.js)
prioritizes opening models and simple stand-ins, then non-model jobs
ahead of ordinary models.

The reason for the ordering showed up in request timestamps. With the
whole horizon competing over HTTP/2, the map underfoot arrived after 42 s.
On another build, even a cached square waited 5–7 s for its trees. Faster
decoder code cut a fifth off its own work and nothing off one startup
delay. Logging missing tiles by level exposed 174 distant blocks being
counted as near.

For context, these were seconds to uncover the street on 2026-12-24 over
Wi-Fi through an HTTPS tunnel. The definition of ready has changed since.

| Cache state | Earlier player | Later player |
|---|---|---|
| Cold files and shaders | 76, 77 | 57, 58 |
| Cold files, cached shaders | 51–56 | 33, 35 |
| Repeat visit | 32, 32, 36 | 13, 18, 19 |

Test a missing file and a briefly interrupted connection separately.
[Download retries](../player/src/release.rs) back off from 0.5 to 4 s.
Keep an unavailable file from blocking unrelated work indefinitely.

## Drawing programs

On the tested iPhone a large pipeline could stall the page for 1–2 s,
including receipt of completed requests. That creates a burst of work
when rendering resumes. Capture pipeline creation on the same timeline
as the worker backlog.

- **Hash the final WGSL across launches on the affected device.** An
  unstable iteration order changed 44 of 69 shader texts between starts.
  Fixing the order in [wesl](BEVY.md) took repeat compilation from 26 s
  to 0.3 s. Two Mac runs had missed it.
- **Count variants for the action that stalls.** A visibility range on
  parked cars but none on the driven car cost 2.3 s on entry. Sharing the
  variant reduced the longest frame to 27 ms. The prepass accounted for
  up to 20 of 52 programs. [Touch cameras](../player/src/look.rs) use FXAA.
  Check other cameras when changing shared rendering code.
- **Measure compilation concurrency.** Twenty requests together stalled
  Safari for 30 s. [The page](../player/web/index.html) starts asynchronous
  render pipeline builds one at a time in Safari with a frame between them.
  Skipping a one-shot compute pass while its pipeline builds can permanently
  lose the data it should have copied.

## Safari's own ways

**Re-entry is a separate workload.** A new page once inherited 1,363 MB
from the preceding page and died 20 s later. With
`Cross-Origin-Opener-Policy: same-origin`, five navigations started in a
new process at 8 MB and peaked at or below 1,473 MB. A reload in place
could still reuse the process. Check the final document response for
every spelling of the route, including the trailing slash. Test with the
same headers locally. The player destroys the device on `pagehide`.

[The browser entry point](../player/web/index.html) also handles a
temporarily unavailable adapter, rewrites WGSL for Safari's handling of
texture and sampler names, and resolves the module URL explicitly. Use
a secure context. For a phone reaching a development machine, serve
HTTPS with a certificate the phone trusts. Pass touch settings to workers
from the page. Check texture compression features on the actual adapter.
The tested iPhone exposed BC alongside ETC2 and ASTC.

A crash at a modest footprint can be unrelated. Some loads failed near
700 MB. Two reports named `CalleeGroup::installOptimizedCallee` in `BBQPlan::work`. Keep the
crash report with the run.

## Finding out what is wrong

### Ask the phone why the page died

On an unlocked development phone we used the following commands with
`pymobiledevice3`. The process sample is a snapshot. Run it repeatedly
alongside the route. For finer resolution we used `Sysmontap` to collect
both processes once per second over one connection.

```sh
uvx pymobiledevice3 syslog live
uvx pymobiledevice3 developer dvt sysmon process single -f name=com.apple.WebKit.WebContent -k name -k pid -k physFootprint
uvx pymobiledevice3 developer dvt sysmon process single -f name=com.apple.WebKit.GPU -k name -k pid -k physFootprint
uvx pymobiledevice3 crash ls
```

Look for `exceeded mem limit`, `memory pressure`, `phys_footprint`,
`Dirty memory per VM tag` and `termination reported by launchd`. We saw
`ActiveHard 2048 MB (fatal)` for WebContent. Match PID and timestamp.
Background tabs also appear in jetsam logs. Use `crash pull` for crash
reports and `syslog collect` with `/usr/bin/log show` for past events.

With full Xcode selected, set `DEVICE` and `URL` for the run.

```sh
xcrun devicectl device process launch --device "$DEVICE" --payload-url "$URL" com.apple.mobilesafari
xcrun devicectl device capture screenshot --device "$DEVICE" --destination shot.png
```

`devicectl` can interrupt the sampler. Verify continuity before using the
trace. Opening `about:blank` for two seconds helped separate runs. Check
the new PID. Keep captures private and prefer canvas images so that phone
notifications stay out of the record.

### Let the page report to the Mac while it lives

The page may get no final callback. Send small, timestamped samples to a
local collector throughout the run. A useful minimum is a run ID, elapsed
time, camera position, loading state, frame interval, live and peak heap,
worker charges, pending uploads, mesh capacity and image bytes. Attach
asset IDs and stage changes as events. Log console errors and `device.lost`.

Instrument before the player starts. Wrap `createBuffer`, `createTexture`,
their `destroy` calls, shader module creation and pipeline creation. Group
similar labels, then collect stacks only for the growing class. Avoid
holding strong references to the objects being counted. Finalization
callbacks can lag or never arrive. A build retaining WASM function names
makes sampled stacks readable.

Repeat the decisive run without the wrappers and sample externally. Our
instrumented page once climbed from 1,779 to 1,975 MB after a flight.
An uninstrumented stationary run stayed flat. The routes differed, so
neither the player nor the instrumentation could be cleared by that pair.

### Drive it, and look

Pin the world release and player hash. Record hardware, OS, viewport,
graphics settings, cache state and sampling interval. Alternate builds and
route order, run one test at a time, and keep failed runs in the results.
Use the same dwell times. A longer stop can drain the queue between arrivals.

| Run | What to hold constant | What to inspect |
|---|---|---|
| First visit and warm revisit | Start pose and network path | File and shader caches separately, time to control, time to full detail |
| Long stationary view | Scene and camera after load | GPU slope per frame, creation rate, step changes over several minutes |
| Travel between dense places | Route, speed, stops, then reverse order | Peak during overlap, ground continuity, pending requests and recovery after draining |
| Leave and return, then reload in place | Same URL and headers | PID reuse, initial footprint and whether memory rises with each visit |

Use the player's demo or teleport controls. If driving the canvas with
synthetic pointer events, supply the offsets and coalesced events the input
library reads. Verify the route from positions and images. One entire tour
stayed at the start. Capture the first view and the settled one. A test
that silently dropped geometry can produce excellent memory numbers.

### Look inside on a Mac

A `WKWebView` exercising the coarse-pointer path lets you change one thing
at a time and sample page and graphics processes with `proc_pid_rusage`.
For one view the Mac used about 275 MB less than the phone. Do not apply
that difference as a correction factor. Use `footprint PID` for memory
categories, `heap PID` for owners and `sample PID` for a stall.
The native player is useful for symbolized allocation stacks in shared
code. Validate Safari and OS behavior on the device that failed.

### Build fast while searching

Use the [web build](../player/web/build.sh) with `WK_WORLD_CHANNEL`,
`WK_PLACES` and `WK_PICTURES` set as for release. For quick iteration we
used `CARGO_PROFILE_WEB_LTO=off`, `CARGO_PROFILE_WEB_CODEGEN_UNITS=16`
and `CARGO_PROFILE_WEB_INCREMENTAL=true` in a separate target directory.
This cut one rebuild from 13 minutes to about 23 s and enlarged the
binary. Repeat memory comparisons with release settings.

## What misled us

A probe that emptied the page when hidden made a tab switch look like a
crash. A query parameter chosen for a test collided with a player option.
When a failure appears only under automation, repeat the action manually
on an unmodified build. Separate the cost of the probe from the cost of
the route.

Check that the served HTML points to the intended content-hashed program
and asset directories. Match the downloaded WASM digest to the build.
An unsuccessful build once left the previous binary ready to test.

Run `node --test player/web/workers.test.mjs` for worker scheduling and
`cargo test` in [player/](../player/README.md) for the affected policy. Those
tests can establish ordering, accounting and cancellation. A convincing
performance result also names the process and peak that changed, shows
what was drawn at that moment, reports any added latency, and gives a
route on which someone else can try to disprove it.
