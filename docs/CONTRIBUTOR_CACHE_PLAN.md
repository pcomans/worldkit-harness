# Contributor build cache

The builder checks for verified terrain meshes by default. This checkout
has **no release host or verification key**. It makes no public cache
requests until a release pins both. The public cache never supplies wall,
road or terrain field solutions. It cannot replace survey inputs.

## Build with or without downloads

Run the normal build. To prevent public cache requests for a command, use

```sh
WK_PUBLIC_BUILD_CACHE=off npm run build -- "$PLACE" "$OUT" --grade
```

The variable accepts `on` (default) and `off`. The tile writer reports the
policy when it starts. With a pinned source, the builder checks each
[terrain window](INCREMENTAL_BUILDS.md#local-terrain-windows) in order.

1. Prefer a verified local solution. Stop on a damaged or conflicting file.
2. On a miss, check the signed index for the window’s level 14 ancestor.
   Match the exact window key, tile address and Node executable digest.
   A compatible bundle supplies only mesh geometry. Validate its length,
   digest and each member before decoding. Verify the archive key again.
3. Compute missing windows locally. Assemble the scene and run the usual
   checks even if every mesh was reused.

Opting out keeps verified, unexpired imports usable offline. It does not
disable source downloads or a separately configured private B2 mirror.
For a cold comparison, use an isolated cache with verified source inputs,
no solutions or imports, private sync disabled and public reads off.
Never delete a shared cache to run a comparison.

A configured reader uses anonymous HTTPS GETs via curl. The host sees the
IP address, coarse area and requested object hashes, which can reveal
where a contributor is working. The client sends no local task keys,
paths or credentials. No contributor writes to the public store.
Imported pages and objects live in `public-windows/<verification-key-digest>/`
under the shared cache. A missing index, expired page, different runtime
or absent key allows local computation. A service outage or a client
timeout discards partial bytes and disables further requests for that
build. A missing advertised object, explicit truncated response, bad
signature, rollback or conflict stops the build. Investigate the named
failure before retrying. A damaged retained import can also fail offline.

### Transfer limits

The reader allows three seconds of cumulative network time for misses
per build. Missing remote indexes count even when an unexpired local
copy supplies the mesh. Successful lookups do not replenish time spent
on earlier misses. Once the allowance runs out, the reader can still
use verified local data and compute missing meshes.

The first lookup in an area pays for its index. If that window has
changed, the lookup counts as a miss even when a later window in the
same area matches. This bounds the cost of probing areas with no usable
results. In a partially published region, traversal order can therefore
affect how many areas the reader reaches.

Each index request has at most 1.5 seconds, limited by the remaining
allowance. An exact match in a signed index permits a bundle transfer
of up to 4 MiB with its own eight-second deadline. Connection setup
has a 1.5-second limit. Total transfer time can exceed three seconds
when the build finds matches. A timeout stops further network requests.

## Publisher and trust boundary

[Publishing](PUBLISHING.md#contributor-terrain-meshes) is separate from
game activation. A release pins the HTTPS store prefix, Ed25519 public key
and minimum generation in [window-source.mjs](../pipeline/lib/window-source.mjs).
Neither a place nor an environment variable can select a different signer.
A new key has its own host prefix and local history. Offline readers
cannot learn about revocation until they update or reconnect.

### Release decision log

- Make capture explicit. Routine builds retain shared reuse. An owner
  requesting a fresh publication pays the cold cost in a separate store.
- Bind the signed package to the joined receipt and an independent
  whole-area approval. A valid index alone cannot authorize publishing
  that area for a different release.
- Keep the player channel update last. A mesh failure leaves the player
  channel alone. Earlier area writes may already be visible.
- Keep the normal player release independent of signing. Supply
  `--meshes` only for [reviewed packages](PUBLISHING.md#contributor-terrain-meshes).

## Signed window rehearsal

Use an absolute scratch directory and the machine lock. Run the small
fixture for the boundary case and the dense fixture for repeated timings.

```sh
node tools/machine-lock.mjs run --name=signed-windows --budget-min=<minutes> -- nice -n 19 node tests/bench/signed-windows.mjs
node tools/machine-lock.mjs run --name=dense-windows --budget-min=<minutes> -- nice -n 19 node tests/bench/signed-windows.mjs --dense
node tools/machine-lock.mjs run --name=window-faults --budget-min=<minutes> -- nice -n 19 node tests/bench/signed-windows.mjs --faults
```

The [runner](../tests/bench/signed-windows.mjs) starts with an empty
private cache. It compares the seed against a separate cold CLI build,
including the tile inventory, generated selections, normalized reports
and diagnostics. It checks that the 45 recorded terrain tasks match the
complete window inventory. Only those synthetic archives are eligible.
The runner generates a disposable signing key after the comparison.
The loopback server holds only the resulting index and object bytes.

The [child](../tests/bench/bundle-child.mjs) substitutes only the
release pin with a local address and disposable public key. It checks locally produced results first. On a miss,
it can read a signed index for a grid level 14 ancestor and an immutable
bundle by digest. A local GET discloses the coarse area or object hash.
It sends no local key, path, unpublished revision or credential. The
fixture uses HTTP on numeric loopback, with no redirects or proxy.
This test does not exercise Internet delivery, TLS or production keys.

The runner explicitly exercises the default and `WK_PUBLIC_BUILD_CACHE=off`
in separate build processes. Opt-out keeps verified imported results and
prevents the rehearsal transport from running. An empty opted-out cache
computes locally. Check `build.log` for policy, `events.jsonl` for import decisions,
`server.jsonl` for observed requests and `report.json` for payload bytes,
unused mesh bytes, hits and elapsed CLI time. The environment variable
does not activate a public service in an ordinary build.

### Reusing part of a larger selection

A synthetic trial signed the 45 windows of the two-cell fixture, then
built only the eastern cell with `--cells`. Each run started with an
empty private cache. [Window-local ranks](INCREMENTAL_BUILDS.md#local-terrain-windows)
raised signed hits from 2 to 14 of 23 in each case. Nine windows still
had different inputs. The western survey edit changed three eastern
tiles across T0, T1 and T2. The paint edit changed seven tiles.

| Eastern selection | Opted out | Signed loopback |
| --- | ---: | ---: |
| Unchanged | 10.33 s | 9.11 s |
| Paint | 9.56 s | 11.20 s |
| Survey across boundary | 9.26 s | 12.08 s |

These are single CLI runs after an 8.9 minute queue. Each signed run
made two requests totaling 80,123 bytes, including 37,818 unused bundle
bytes. Opt-out made none. All 29 delivered files per selection, generated
records and six normalized reports matched the corresponding clean and
pre-change builds. The hit rate improved. These small runs establish no
consistent elapsed-time gain.

### Decision log

- Pass the reader through the tile writer. The shared solver cache stays unchanged. A mesh source change resets window keys once while preserving existing road, wall and field keys.
- Retain an immutable copy of each signed page before updating the active page. Recheck earlier generations even when an intervening release dropped a key. A changed archive under the same key blocks publication. Preserve the original signed bytes or investigate the producer.
- Bound client wait time across the build. Distinguish an expired client timer from evidence of a truncated object.

- **Bundle adjacent windows.** The [individual transfer measurements](INCREMENTAL_BUILDS.md#window-transfer-between-checkouts)
  showed that serial latency can eliminate the benefit for small tasks.
  Group by level 14 ancestor. Limit bundles to 4 MiB and index pages to
  256 KiB. The signed list gives the order, exact length, digest, tile and
  local dependency key of each archive. The reader verifies the complete
  bundle and its members before handing a matching window to the same
  archive decoder used for local results.
- **Keep provenance.** Store signed pages and imported bundles separately
  from locally computed solutions. Reuse requires the current window key,
  address, executable digest and unexpired trust record. Preserve older
  signed generations to detect rollback or different archive bytes for
  one key, including in offline builds. A byte difference is sufficient
  to stop this trial, even if two encodings could represent the same mesh.
- **Keep failures distinct.** A missing area or key is a miss. Expired
  data requires local computation. Report an unavailable service and
  stop trying it for this build. Abort on a missing advertised bundle,
  failed signature, incorrect inventory, checksum failure, conflicting
  history or rollback. The private solver mirror stays separate.

### Measurements

The paired publisher and reader used a synthetic two-cell build.
The local store returned one signed index and one immutable bundle
(80,150 bytes total). A paint edit reused all 45 windows in 11.18 s
versus 18.23 s cold. A survey edit reused 36 windows in 16.63 s versus
23.16 s cold and downloaded 18,008 unused bytes. Both offline repeats
and the empty opted-out build made zero server requests. The empty
control computed all 45 windows. Tile inventories, normalized reports,
selection files and diagnostics matched the cold builds. These single
runs exclude over nine minutes of queueing and nearly three minutes of
CPU wait. They do not predict Internet latency or a general speedup.

In an earlier transfer experiment with the denser synthetic survey, three alternating paint comparisons
took a median 31.85 s cold and 12.40 s with imports, a 61% reduction.
Each trial fetched 1,141,951 bytes in two GETs and reused 45 windows.
The opted-out repeat used the signed local copies in 11.28 s and the
server received no requests. The three grading stages were local.
Elapsed times exclude over 16 minutes of machine queueing and about
one minute waiting for CPU load to fall. This is a loopback result for
one fixture and one executable. The test counts requests at the fixture
server and traps attempts to reach its transport while opted out. It
does not audit every socket on the machine.

### Failure and recovery checks

The `--faults` trial changes only the allowed road crossfall to 0.001.
This changes the verdict without changing the terrain mesh inputs.
The cold build and the reader with 45 signed hits both exited with
status 1. They reported the same 2,417 undrivable readings, matching
diagnostics, generated selections and tile inventories. Neither failing
run supplied the published fixture. A mesh hit carries no build verdict.

The remaining cases are injected faults on synthetic data.

| Trigger | Observed behavior |
| --- | --- |
| HTTP 503 on the index | One request, reported outage, 45 local computations and cold-equivalent output |
| Altered index signature | Stopped before retaining an index or accepting a mesh |
| Altered bundle or truncated HTTP body | Stopped with only the verified index retained. No mesh was accepted |
| Retry after truncation using the same directory | Two requests, all 45 hits, output identical to cold |

The [worker tests](../tests/window-bundles.test.mjs) start two readers
against one empty directory. Both receive the same verified result.
Another trial pauses a download, installs a newer generation from a
different worker and resumes the older download. The stale reader stops
and offline lookup selects the newer generation. A separate injected
history with conflicting signed results also stops offline reuse. These
tests do not measure production failure rates or cover every possible
interleaving.

## World tree and dependency graph

Use the existing grid to discover work. A generated build index beside the runtime index would point from a cell to candidate task records. Multiple cells can reference one regional solve. Publish only immutable metadata and content-addressed objects outside Git. Gameplay never requests this index. A fork can start from a published base revision. Revision and cell identity alone never authorize reuse.

The scheduler follows dependencies. The rebuilder checks recorded inputs and restores verified outputs, following [constructive traces](https://www.microsoft.com/en-us/research/publication/build-systems-la-carte/). A façade colour edit can leave the terrain task unchanged. A road edit may invalidate a connected solve across many cells.

1. Derive a canonical, versioned key independently from current verified inputs. Include task identity, scope and frame, all consumed bytes and dependency digests, membership and absence, order, borders, effective settings, transitive producer code, schemas, runtime, platform and numerical environment. Default to a wider scope. Disable reuse for any task with unbounded inputs or nondeterminism.
2. Require exact agreement with the entire dependency record on every hit, including local and joined-run shortcuts. Never accept partial keys, timestamps or nearest versions. Preserve the evidence needed for every check. Run validation in full initially.
3. Authenticate the published record with a pinned WorldKit verification key. Bind the task key, dependency record, output inventory, sizes and hashes. Verify the actual bytes before decoding. Install atomically into shared machine storage. Reject conflicting outputs for the same key. No unchecked local promotion to trusted publication.
4. Report an absent candidate or unsupported platform as a miss. Report an unavailable public service and compute locally when inputs allow. Stop on signature, integrity, schema or declared inventory failure. Keep private mirror error policy intact.

## Safeguards from independent review

Fable 5.2 reviewed the design text. Its central concern was a missing dependency. A perfectly authentic result can still be wrong for a dirty checkout.

- Start with a digest of actual harness files, including local changes. Freeze inputs through execution and promotion. Trace file reads, directory listings, failed lookups, environment and tool use in tests. Fail on undeclared dependencies. Only narrow the digest once the same tests prove isolation. Require exact platform matches initially.
- Cache successful tasks only. Replay warnings and reports. Recompute checks and preserve any failing verdict. Quarantine conflicting records and disable the task's reuse pending investigation.
- Bind a cache generation to keys and signed indexes. Pin a minimum generation in the harness, remember the highest authenticated generation and reject rollback. Check provenance on local imports too. Expired trust metadata requires revalidation or local computation. Opt-out must never refresh it over the network. Offline clients cannot learn about new revocations until they reconnect or update.
- Publish only from a clean, cache-disabled build of pinned inputs. Isolate signing from build code and fork jobs. Restrict anonymous access to object reads without listing. Review redistribution rights per source and include required attribution.

## Delivery gates

1. **Prove local keys first.** Extend [phase 1](INCREMENTAL_BUILDS.md) with dependency auditing and forced misses. Change one input at a time, including deletions, neighbouring edges, tool versions and code. Compare every output, report and verdict against isolated cold builds. A single false hit blocks that task. Estimate eligible hits across supported environments and measure verification plus transfer against local execution using fixtures. Stop before publication work if projected savings are negligible. Obtain approval for the interface, second source and formats before gate 2. Defer paid hosting and public access until separately authorized.
2. **Rehearse publication.** Only a protected WorldKit job on reviewed revisions may sign and publish. Start with one deterministic, redistributable task. Allowlist all derived data and metadata. Exclude private archives, credentials, machine paths and restricted inputs. Publish verified objects before the signed index. Use an isolated local server and disposable keys. No live uploads.
3. **Prove contributor behavior.** Test a fresh clone, edited fork, warm repeat, opt-out, outage, tampering, interrupted writes and concurrent worktrees. Assert zero contributor writes to the public endpoint and zero public DNS lookups or socket connections with opt-out, including in subprocesses. Compare cold and restored results, requests, bytes and elapsed time. Measure whether restore beats recomputation.
4. **Document before enabling.** Update README quick start, build help, pipeline and storage guides together. Show default behavior, opt-out, data sent and received, disk location, trust boundary, troubleshooting and a clean comparison. Print effective policy and per-stage hit, miss and rejection reasons. Verify examples in a clean environment. Require independent review and resolution of material findings at each gate.

## Decision log

- Pass the reader through the tile writer. The shared solver cache stays unchanged. A mesh source change resets window keys once while preserving existing road, wall and field keys.
- Retain an immutable copy of each signed page before updating the active page. Recheck earlier generations even when an intervening release dropped a key. A changed archive under the same key blocks publication. Preserve the original signed bytes or investigate the producer.
- Bound client wait time across the build. Distinguish an expired client timer from evidence of a truncated object.

- Owner-only publication keeps contributor machines and pull requests outside the trust boundary. Public distribution must be physically separate from private B2 synchronization.
- Default reads make the speedup available on a first build. An explicit opt-out keeps network use under contributor control.
- Spatial lookup limits downloads. Exact task dependencies govern correctness across cell boundaries. Cache eviction only increases work.
- The builder and publisher share one signed format. Live trust pins, public uploads and hosting costs require separate approval.
