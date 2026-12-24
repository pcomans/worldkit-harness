# Surface First v2 — three independent experiments

15 December 2026 · proposed research protocol · no production change

The decision is which single change merits a larger trial. Run boundaries first, then confidence, then structures. Each trial starts from the same Surface First control. Never carry a previous treatment into the next comparison. A combined treatment would need a separate interaction test.

## Freeze the comparison

Use the full-world Surface First recipe on harness 4522c782 and places 87a0ae2. It fits pavement on a 1 m survey grid and blends corrections into the background before Worldkit grades roads. Keep its exact inputs, road polygons, grading settings, displacement limits, validation, output levels, collision, materials and cameras fixed. Record the toolchain, survey dates, vertical datum, area bounds, hashes of source and fitted grids, and per-stage differences. Preserve failures. A build that stops before export supplies no final-mesh result. If the control stops, retain its failure case and use paired complete smaller sites for other questions. Never disable the failed check.

For masked evaluation, rebuild both sides from the same remaining returns. Remove returns at masked XY before deriving grids, support, anchors or any other features. Exclude cases where an affected input can still see the full raster. The unmasked playable world is a visual reference only. Keep the untreated grid and ordinary Worldkit as context. Compare each treatment to matched Surface First.

Use existing downtown, island and Helsinki examples for development. Freeze fresh geographic blocks with entire structures and approaches together before tuning. Include flat streets, hills, walls, shorelines, crossings, carports and ordinary intact pavement. Record the full denominator and exclusions. Separate measured, inferred and unknown heights. Prefer measured evidence at conflicts and report unsupported geometry explicitly. Never repair a missing mesh face by changing its elevation.

## A · Preserve mapped boundaries

**Question.** Can a sharp wall survive without turning a nearby ramp into a cliff?

1. Freeze trusted wall, cliff, stair, building and shoreline boundaries. Keep mapped openings and connected ramps open. Capture cross-sections perpendicular to each break and control lines on unbroken slopes. Include stale or horizontally shifted lines as separate stress tests.
2. Restrict plane support, background smoothing and propagation of corrections to the same side of each verified break. Leave all other weights unchanged. Never infer a vertical wall from a line alone. Where the representation cannot encode two heights at one XY, record a separate geometry requirement.
3. Compare top and toe elevation, lateral position, transition width, break height retained and new false steps. Check crossings and entrances from both sides. Use dated imagery for visible shape and independent profiles or synthetic truth for numerical claims.

**Advance** if both top and toe errors improve on held-out supported breaks, with paired block intervals excluding zero improvement, and there are no new blocked paths or false breaks on controls. If the toe remains a bank, test explicit wall geometry separately.

## B · Decide when to apply Surface First

**Question.** Can we preserve reliable streets while keeping useful repairs?

1. Keep the road grader. Compute support before thinning, including ground density relative to nearby same-level open pavement, nearest return, angular coverage, competing height modes, longitudinal residuals and anchor agreement. Keep mapped cover separate. Freeze a simple support-only rule first. Flag ambiguous levels or absent anchors for review.
2. Compare applying the same Surface First correction everywhere with applying it only on supported, repairable stretches. Outside selected correction and blend areas use the untreated input to the same grader. Record pre-fit, post-fit and final displacement. No new estimator, wall rule or structural edit in this arm.
3. On development data use nearest-rank P95 and the page 15 test. For N matched errors and rank r = ceil(0.95 N), count how many exceed 0.8 times baseline P95. At least that count minus (N − r), floored at zero, must be fixed. Include every affected junction, blend and downstream triangle. Omit the footprint bound when influence is unknown. For independent patches compare best possible net fixes including new errors. Rerun interacting edits together. The 10% inspection budget is separate from any edit budget.
4. Measure new errors above 30 cm on previously accurate intact pavement, strip and wedge P95 by width, correct abstentions and repair coverage. Compare against always-on Surface First and report untreated-grid context. Never select interventions using sealed heights.

**Advance** if the paired interval shows fewer newly wrong intact bins than always-on Surface First and the upper bound on masked-strip P95 deterioration is below 5 cm. Report the original 20% improvement target versus untreated alongside this comparison. Keep it as the original experiment’s gate. A detector that finds bad ground without reliable repairs can inform review only.

## C · Separate ground and elevated structures

**Question.** Can we preserve access beneath a roof or deck without creating a false through-route?

1. Freeze level identities and access evidence independently. Include verified underpasses, covered public passages, open-sided carports, enclosed foundations and tunnel portals. Pair a synthetic road scanned with and without a bridge. Use a closed building as a negative control.
2. Retain the Surface First ground estimate. Constrain connected ground and deck separately at verified approaches. Apply footprint exclusions only to verified enclosed ground contact in the test inputs. Keep unknown access flagged. Do not introduce confidence weighting or boundary smoothing changes. Log separately whether a defect came from masking, a wrong level, a missing face or collision.
3. Sample the whole clearance profile against the underside, verify ground and collision continuity at both ends, and traverse the lower and upper routes independently. Check end walls, false entrances and new deck intersections. A nearby municipal clearance can check headroom only after matching the structure, direction, date, lane and vertical reference. It cannot establish ground elevation.

**Advance** if a verified blocked or broken route recovers with no new false passages, portal failures, clearance violations, uncovered ground, collision losses or changed deck connectivity. Withhold real-height sign-off without independent support.

## Shared decision record

Report signed bias, absolute P95, lost and gained samples separately, steps above 30 cm per metre, route resets, floor contact, wall profiles, mesh seams, validation deltas, time and disk use. Use 10,000 paired block resamples with a recorded seed and 95% intervals. Show every block. Wide intervals are inconclusive. No new validation failures or lost coverage may be hidden by an improved average.

Capture 16 neutral views and the five diagnostic cameras in the game per arm, plus both directions at changed sites. Provide matched clean and checkerboard views, direct map links for real sites, fullscreen toggle, red diff, arrow navigation, comments, ties, both good and both bad. Persist votes locally. Blind the arm order, freeze AI judgments before human review and report them separately. Keep the 18 previously selected regression stretches out of the neutral score. Report appearance, traversability and survey agreement separately.

Deliver a per-arm run manifest, replay command, per-block CSV, matched viewer and a one-page go, revise or stop decision. No combination or rollout follows automatically.
