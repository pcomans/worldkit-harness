# Can grading be local without changing the world?

**Reviewed proposal · Gate 0 measured. No solver change approved.** Keep the current mathematical objective, road order and checks. Defer numerical reuse until representative measurements justify it. Consider a change to solver semantics only if measurement shows that exact reuse is insufficient.

**What followed.** Independence, not speed, was the reason to go on: roads are now fitted in sections, and what an edit can change is named before the solve. See [PARALLEL_TERRAIN.md](PARALLEL_TERRAIN.md). The rest of this page is the earlier study.

**The guarantee we want.** For a frozen revision, selection, frame, inputs and toolchain, a warm build must produce the same world and same verdict as a clean build. Any edit with an unknown dependency costs more computation. No fixed distance is promised for an arbitrary edit.

## Grading Gate 0 results

**Stop before implementing solver reuse on this evidence.** On a two-cell survey edit, ordering and factorization accounted for 0.047% of elapsed time. The three grading computations together accounted for 8.05% (7.20–8.63%). Even eliminating those computations entirely would miss the proposed 10% target here. Near and far meshing including writing accounted for 75.1% (73.5–75.2%). Prioritize measuring repeated mesh work. Retain the regional solver.

The [earlier large build](INCREMENTAL_BUILDS.md#what-the-cache-already-buys-us) timed 1,147 ways in aggregate. Five mapped ways in two cells cannot establish how the numerical share scales. The available observations also give no reliable frequency of survey, road, wall or unrelated edits. Before a production decision, collect a stage breakdown during a separately scheduled representative build and measure the edit mix. No rebuild is required for this report.

### Reproduction and controls

With the machine lock and scratch root configured as in [Phase 0](INCREMENTAL_BUILDS.md#phase-0-result), run the [synthetic benchmark](../tests/bench/grading-profile.mjs).

```sh
node tools/machine-lock.mjs run --name=grading-gate0 --budget-min=<minutes> -- nice -n 19 node tests/bench/grading-profile.mjs
```

Three trials on Node 26.13.1 under concurrent load. Each trial uses fresh local caches, fresh child processes and disabled remote sync. The runner writes raw milliseconds, call counts and keys to `grading.json` under the printed scratch directory. Values below are medians with observed ranges. Calculate shares per trial before taking the median.

| Build | Seconds | Range |
|---|---:|---:|
| Ordinary clean baseline | 10.18 | 8.73–10.66 |
| Ordinary clean edited survey | 9.02 | 8.92–9.53 |
| Ordinary unchanged repeat | 8.92 | 8.47–9.21 |
| Profiled cold baseline | 9.90 | 8.79–10.06 |
| Profiled unchanged repeat | 8.26 | 8.20–8.88 |
| Profiled survey edit | 9.84 | 9.21–10.23 |
| Profiled revert | 8.67 | 8.35–9.94 |

All 21 builds succeeded. For each input, tile inventories and hashes, generated selection files and six normalized reports matched the clean reference. The survey edit changed shipped bytes and all three keys. Both the unchanged repeat and revert restored the baseline keys with zero compute calls. The three cache reads took a combined median 24 ms on each of those paths. Independent review prompted the key checks and three ordinary warm controls, run as a follow-up against the original clean caches and included in the runner. Timing variation and fixed execution order preclude a precise instrumentation overhead estimate. The 5% warm overhead criterion applies to a future candidate. No candidate was enabled.

### Where the edited build spent time

| Scope | Median ms | Range ms |
|---|---:|---:|
| Roads computation | 284 | 269–294 |
| Run assignment and shared ground | 1.9 | 1.7–2.0 |
| Drawing parts | 36.9 | 33.3–38.3 |
| Complete run solves | 109 | 104–110 |
| Sampling including per-piece equation accumulation | 7.7 | 7.1–7.8 |
| Remaining matrix assembly | 7.0 | 6.9–7.4 |
| Minimum-degree ordering | 2.0 | 1.8–2.4 |
| Cholesky factorization | 2.5 | 2.1–2.6 |
| Constrained solve calls | 6.1 | 5.7–6.2 |
| Authored field computation | 180 | 166–187 |
| Automatic field computation | 321 | 302–321 |
| Raise brush across both fields | 24.8 | 21.7–29.7 |
| Lower brush across both fields | 32.3 | 28.8–34.6 |
| Remaining field computation | 444 | 417–444 |
| Near and far meshing including writes, excluding measurement probe | 7,402 | 6,766–7,684 |
| Partition iterator | 1,491 | 1,265–1,696 |
| Tile mesh calls | 2,945 | 2,864–3,336 |
| Brotli compression | 639 | 613–652 |
| Road checks | 515 | 515–705 |

Rows overlap. Run solves include sampling, assembly, numerical work, constraint discovery and reporting. Remaining assembly uses exclusive time. Ordering and factorization sum to a median 4.58 ms per edited build. Their timers would include slack work if invoked. No least-slack call occurred here. Remaining field time subtracts both brushes from the two compute callbacks and includes masks and distance processing. The partition, tile and compression timers sit inside the mesh stages. The fixture lacks surveyed wall fitting. These trials establish repeatability for the exercised schedule and machine only.

## Before and proposed after

| Edit | Current whole-stage dependency | Proposed boundary to investigate |
|---|---|---|
| A survey sample changes away from roads | The raster hash changes the road key and both dependent field keys | Re-evaluate the exact elevation queries of each eligible task. Reuse an unchanged solve. Resample the live survey for meshing and checks. |
| An elevation on one street changes | The regional road fit runs again | Rebuild the ordered drawing and constraints. Fit a complete run whenever its numerical problem differs. Consider reusing only the factorization of an identical matrix. |
| A side street disappears at a junction | Regional rebuild | Reconstruct the junction and earlier host geometry in the current order, including removal of old splits. A matching road height cannot certify a triangle. |
| A bank changes beside a wall | Regional field and final wall work | Keep the field coupled until every path of influence is bounded. Recheck affected wall seating against the final terrain. |

These are candidate reuse rules. The existing [two-cell experiment](INCREMENTAL_BUILDS.md#phase-2b-experiment) proved that a one-sided survey edit changed six shipped tiles. It did not establish a maximum radius or a speedup from local grading.

## Where dependencies actually cross

1. **Joining and ordering.** [Run assignment](../pipeline/lib/way-order.mjs) can cut a cycle and reorder runs. Recalculate membership, relationships and order on the current inputs. A road ID or tile address cannot identify a numerical problem.
2. **Drawing is mutable.** [The fitter](../pipeline/lib/way-fit.mjs) draws against earlier hosts, can refuse stretches, roll back and retry. [Surface splits](../pipeline/lib/way-surface.mjs) can modify earlier triangles, even beyond the direct host. A graph of one-way height dependencies omits these writes.
3. **Heights can couple a whole run.** Constraints along a long road can transmit a change across many tiles. Preserve the full run until independence of subproblems is demonstrated. A different numerical library alone supplies no locality guarantee.
4. **The field has several passes.** [The brush](../pipeline/lib/ground-field.mjs) reaches at most 20 m by default for one anchor. Masks, competing raises and cuts, shortest paths, the maximum anchor displacement used to limit searches, and equal-priority heap ordering require separate analysis. That maximum controls search work. It does not prove a distant height changes. An inland water level can depend on the entire shoreline. A piece can carry a corner height across its footprint. Coarse queries also read nearby fine vertices.
5. **Checks have their own reach.** Attribution, connected movement patches, join checks, openings, collision, wall edits and reports can change when a visible edge appears unchanged. Skirts are drawn after grading and cannot certify any dependency.

## Options and decision gates

| Option | Benefit to measure | Main cost or risk | Recommendation |
|---|---|---|---|
| Existing regional solve | Known reference behavior | Large miss on an unrelated edit | Retain as the reference and safe scope |
| Verify whole-stage reads | Skip entire solves for irrelevant survey edits | Trace size and replay cost, hidden inputs | Evaluate first, without changing numerical behavior |
| Reuse a numerical subproblem | Save repeated factorization even after some edits | Assembling the problem may itself dominate | Preferred next experiment if measured worthwhile |
| Solve bounded patches | Avoid recomputing distant field vertices | Proof required for interacting passes, ties, water and pieces | Separate research gate |
| Split roads at tile lines or pin border heights | Hard cap on work | Changes the feasible set, can move a kink into the interior and introduce order dependence | Reject as a transparent optimization |

### Gate 0 — Decide whether an experiment is worth running

Estimate the frequency of survey-only, road, wall and unrelated edits from available build records. Report unknown frequencies separately. On disposable fixtures measure ordinary cache hits, misses and clean builds. Separate sampling, joining, drawing, system assembly, matrix ordering and factorization, constrained iterations, field passes, validation and encoding. If eliminating the candidate work entirely cannot meet the target, stop there.

Proposed screening thresholds, subject to review before measurement, are a 10% median end-to-end saving for the target edit class and at most 5% median overhead on ordinary hits. Include verification, storage and transfer time. Repeat noisy trials until the decision is clear or report inconclusive. Require a net saving across the measured edit mix before rollout. Without a representative mix, report fixture results only.

**Correctness precedes speed.** Repeat clean builds in fresh processes, varying worker counts and scheduling where supported. Compare ordinary and instrumented runs. Resolve any instability before evaluating hits. Start machine-local in isolated storage with no remote sync. Bind the transitive producer and dependency bytes, runtime, CPU features, platform, numeric settings and every resolved input. Use hashes to locate candidates and compare exact ordered input bytes before reuse, preserving signed zero, types and dimensions. Encode missing values explicitly and refuse unexpected nonfinite values. Require separate cross-machine evidence before sharing.

### Gate A — Verify whole-stage reads

For survey-only edits prefer a pure sampling step if all queries can be enumerated up front and the solver can be denied direct raster access. Otherwise evaluate an ordered trace only where all raster access can be mediated. Bind all other inputs and parent outputs, including frame, coverage and sampling rules. Record coordinates, road identity, missing values and exact returns, **including reads inside rolled-back attempts**. A changed answer could prevent the original refusal.

Replay against the new survey. Equal answers suffice only if the same deterministic state and prior answers determine each next query and all other observations are identical. If that cannot be established, recompute regionally. A changed answer runs the stage and rechecks its consumers. A hit restores immutable solved data and reconstructs queries on the new surface. Keep authored and automatic fields distinct. Resample the live survey downstream.

### Gate B — Reuse only the initial matrix factorization

[LeastSquares](../pipeline/lib/limited-least-squares.mjs) computes `cholesky(P, minimumDegreeOrder(P))`. For identical sparse matrix dimensions, ordered indices, values, variable mapping, ordering and arithmetic environment, investigate reusing that immutable factor alone. Verify that solving with it leaves no shared mutable workspace. Charge the cost of matrix assembly, matching, copying and ordering to the experiment.

For example, an elevation edit could change the right-hand side while preserving the matrix. Today the run factors the matrix and solves again. Under this proposal it could skip factoring, then solve afresh with the new right-hand side. [Constraint discovery](../pipeline/lib/way-solve.mjs) depends on intermediate solutions. A previously inactive tilt can become binding. Yesterday's imposed rows cannot identify today's problem.

Recompute the unconstrained solution `x0`, active rows, multipliers, slack gap, counters and diagnostics from fresh state. Preserve drawing, host splits, checks and retries in their original order. [Run acceptance](../pipeline/lib/way-fit.mjs) can still fail after numerical success. Discard pending entries on rollback. Admit candidates only after `surface.keep(mark)` and successful stage checks. Initially exclude stages with refusals or failures from reuse. A future full-result proposal would need every ordered profile and candidate tilt before discovery, plus all numerical inputs and diagnostics.

### Gate C — Prove field locality before changing scheduling

For each pass list every input it can observe, the output it owns and all adjacent reads. Compose the bounds across passes. Keep whole-object dependencies for water, authored patches and coupled road runs. Treat missing evidence as regional scope. Compute both fine and coarse output and preserve attribution. A cropped window must never turn its artificial boundary into the edge of the survey. Compare candidate output with the regional reference across different window origins and processing orders.

Sparse vertex IDs depend on regional bounds and retained blocks. Add a distant disconnected road that renumbers local vertices. Reconstruct attribution in the current indexing or reject the hit. Require a dependency argument for each pass plus seeded randomized comparisons against the regional result, recording seeds and minimized failures. Passing fixtures alone cannot establish a bound.

A proposed stable tie-break, changed traversal, new road cut, revised objective or new cache format needs its own before-and-after example and approval. For example, choosing the lowest global anchor ID for equal moves could change which road receives a warning even when the heights match. Such a result fails this proposal's equivalence requirement.

## What would falsify the proposal?

- Perturb the first and last sampled height by one representable step, change a missing sample, change a mask, move and delete a crossing, split and merge runs, introduce an ordering cycle, and force a refused stretch. Include a long road with active constraints and a disconnected control.
- Test opposing equal moves, a remote maximum, a winding path around a mask, shoreline minimum, piece corner, coverage edge, four-cell corner, surveyed wall and coarse transitions. If a case is absent, leave its reuse disabled.
- Deliberately omit an input, mix old and new neighbors and corrupt a stored array. The oracle must catch stale results. Treat verified absence as a miss and refuse damaged evidence by name. Accept no partial, failed or conflicting entry.
- Compare ordered unrounded results, provenance, topology, shared positions before encoding and shipped sides after encoding, collision, per-file hashes, inventory, normalized reports, warnings, failures and verdict. Review matched in-game views. A single unexplained difference disqualifies that scope.
- Measure at least three paired trials per edit, including clean, warm, version change and revert. Report median and range, time spent verifying, bytes transferred, peak memory, disk use and actual tasks run. Grow distant coverage independently of edit size. Stop if end-to-end work does not improve or resource costs outweigh the savings.

## Rollout gates and recovery

Any later trial would run under the existing regional build path. First compute both results in isolation and always use the regional result. Require zero unexplained discrepancies. Before enabling hits, specify the audit rate, opt-out, version namespace, resource budget and rollback owner. Recompute a sample of hits against clean results before use. On disagreement, stop the build, identify and quarantine the entry, disable the affected scope and invalidate derived entries. Resume with a clean regional run. Require root-cause review and fresh equivalence evidence before re-enabling reuse.

## Decision log and review

- **Retain regional semantics.** Exact equivalence, a fixed geographic radius and bounded runtime are different guarantees. Only equivalence is required here. If an edit reaches the entire connected system, recompute it. A hard radius would require a separate decision about acceptable changes to the world.
- **Measure first.** Fable reviewed the draft text and requested economic thresholds, deterministic replay, machine isolation and recovery controls. The thresholds above are proposals. No speedup has been measured for these options.
- **Narrow the numerical boundary.** Two independent AI reviewers inspected the code. Both identified adaptive constraint discovery. The numerical review also identified late rejection and lost diagnostic state. The terrain review identified sparse vertex renumbering. These are design risks identified by inspection. Their frequency in real edits is unknown.
- **Defer field partitioning.** Gate C remains a research question. No fixed radius, new solver, command, cache format, production change or public distribution is authorized. Each experiment needs approval and independent review. Defer representative checks until the ongoing build finishes and existing outputs can be read without mutation. This proposal requires no world rebuild.
