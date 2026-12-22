# Can we tell where the ground survey is wrong?

Proposed experiment • December 15, 2026 • No production change

Proximity to a bridge or tall building tells us where to
look. A shortage of ground returns, their distribution and the surface
they belong to should tell us when to distrust an otherwise valid height.
Test the prediction before letting it move a single vertex.

## Why run it

Worldkit [rejects missing land samples](../pipeline/lib/survey-gaps.mjs)
and [fits grade through covered road stretches](../pipeline/lib/covered.mjs).
An interpolated raster cell can still contain a plausible but wrong number.
And an opening under a transit building can come from a footprint cut even
when the ground estimate is right. We need to tell those cases apart.

In the previous trial, Surface First reduced pedestrian jumps from 171
to 107 against its matched grid control while P95 vertical error grew
from 13.5 to 26.4 cm. The earlier 3dfier fill dramatically reduced area
below −5 m, a screening metric that cannot establish actual hole closure.
Those observations motivate a targeted test. Neither is a success criterion.

## 1. Freeze evidence and establish the cause

Use the existing downtown survey, map revision, 16 neutral cameras and
five diagnostic cameras. Keep those familiar sites for development and
regression checks. Before tuning, reserve fresh, geographically separated
blocks with underpasses, tall façades, open streets and real grade breaks.
Keep an entire structure and its approaches in one split. Record the input
hashes, coordinate and height datums, survey dates, grid, seeds, masks,
test routes and evaluation rules. If fresh coverage is unavailable, label
the result exploratory. Freeze the following proposed numbers before
running the study. They are design choices, not estimates from this site.

At each diagnostic site trace the raw ground returns, source raster,
graded surface, final triangles and collision in a cross-section. Classify
the earliest failure. A missing face above good heights, a wrong footprint,
a deck mistaken for ground and a collision-only defect get separate counts.
Do not repair those by smoothing. If the examples are explained by geometry
alone, prioritize that fix and stop the elevation experiment for those cases.
Include accessible ground under elevated footprints even when the standard
building mask excludes it. Check [existing suspects](SUSPECTS.md), including
their lower certainty under decks, and the covered stretches in `fit.json`
and `todo.json`. A terrain surface that follows a wrong survey exactly can
escape a check based on deviation from that survey.

Divide mapped ground-level vehicle routes into non-overlapping 10 m
segments. Freeze eligible segments before reading errors. Include mapped
crossings and approaches and roads within 10 m of building footprints.
Require a continuous ground-level route and usable anchors. Keep ineligible
open streets as negative controls. Audit pedestrian and stacked routes
separately, including locations where the level is ambiguous.

## 2. Test confidence without changing the world

Compute evidence **before thinning** from classified ground returns. Compare
local density with nearby open ground from the same acquisition, nearest
support distance, directions with support, residuals against local grade
and disagreement between elevations at the same plan location. Record mapped
cover and level separately. A building nearby is a risk indicator, never
proof of bad ground. Unknown classification, misregistration or incompatible
survey dates warrant an explicit flag.

Predict wrong **final baseline ground**, not the presence of a mask.
For each scored segment take one withheld ground height per metre nearest
the centreline within its lane. Require at least five occupied metre bins.
Call a segment positive if at least two bins have absolute vertical error
above 30 cm at the withheld XY. Count missing surfaces as separate failures
and insufficient evidence as unknown. Freeze the ground-level labels
independently of the predictors.

Rank eligible segments by proximity alone, return support alone, both
together and the existing review flags. Compare confirmed errors found in
the top 10% of eligible segments, rounded up, breaking ties by seeded ID.
Unknowns consume budget. Report recall, false alarms, missed severe defects
and abstentions by scene type. Use spatially grouped development folds for
selection. Fit thresholds on training folds only. Require more true errors
found in pooled out-of-fold predictions than the best simpler method.
Freeze all choices before unsealing reserved blocks once for the full trial.

Use two independent checks of the idea.

- **Known heights.** On well-observed eligible segments, hide contiguous strips and
  wedges shaped like real shadows, alongside ordinary 4 m squares. Score
  the squares only for point accuracy if too few bins are occupied. Remove
  all returns inside each mask before computing features, interpolating,
  choosing anchors or deriving any elevation inputs. Rebuild the input
  grid for every arm. Include identical masks on open controls and lightly
  sampled checks on intact eligible stretches (withhold individual evaluation
  points only). Keep withheld heights in the evaluator only. Never
  score a prefilled provider raster as blind to those measurements.
- **Real shadows.** Inspect natural gaps on the unmasked build. Use dated
  imagery for visible continuity and wall shape. Use independent surveyed
  points for numerical accuracy only if available. Record unverifiable
  ground as unknown. A shadow simulated on flat pavement cannot establish
  that a real multi-level crossing is correct.

## 3. Isolate the value of targeting

Proceed only if the confidence rule beats the best simple predictor at
the fixed budget. Use the same Worldkit terrain, partition, grading, deck
handling, buildings, materials and camera settings throughout.

| Arm | Change |
| --- | --- |
| A | Existing Worldkit behavior on the shared inputs, including covered-road fitting |
| B | Apply a constrained grade estimate to every eligible stretch |
| C | Apply the identical estimate to eligible stretches above the frozen risk threshold |

Estimate the longitudinal grade between reliable anchors on both sides
along the same connected ground surface. Apply the proposed elevation
inputs before the existing road fit. Log eligibility, selected spans,
changes before and after grading and all unchanged outcomes. If existing
grading cancels the treatment, report a no-op. Measure total movement
against the immutable, pre-correction survey in every arm. Retain the
60 m covered-stretch and `max_move_m` checks and their failure behavior.
Pin reliable measured anchors. Show inferred heights in orange and
unknowns in magenta in the provenance view.
Preserve crossfall. Keep decks, tunnel levels, building edges, mapped walls,
cliffs, steps and shorelines separate. Never bridge a barrier or infer public
access from a footprint alone. Ambiguous levels, conflicting anchors or an
unsupported span beyond the calibrated range stay flagged and unchanged.
Preserve existing no-data failures. In scratch, retain original and estimated
heights, anchor IDs, reason, confidence and applied displacement. Never
write estimates into the measured cloud. Leave ordinary sidewalks under
the [existing grading policy](GRADING.md) and measure spillover.

## 4. Decide on evidence

Score fixed routes and locations across all arms. Report jumps over 30 cm
per metre and missing samples separately, per vehicle and pedestrian route.
Compare withheld P95 absolute errors on shared support and report coverage
on the full denominator. Show errors by block and mask width. Count exposed
ground, deep pits, seam failures, blocked passages, resets and lost floor
contact separately. Check wall top, toe and position against reference
profiles. A single steep triangle is insufficient evidence of a wall.

Proposed thresholds for advancing to a larger trial, frozen before scoring:

- On eligible masked strips, C reduces P95 error by at least 20% versus A,
  with a paired 95% block-bootstrap interval excluding zero improvement.
  Report every block. If A already has zero error there is no case for repair.
- Against B, require either a clear P95 improvement or comparable recovery
  with fewer newly wrong bins on intact eligible streets. For comparable
  recovery the entire paired 95% interval for C minus B must lie within
  ±5 cm. For fewer new errors require the interval for the difference in
  new-error rates to lie below zero. Use the same 30 cm bin threshold.
  Report displacement on previously accurate pavement. Wide intervals
  crossing the decision margins are inconclusive.
- Count all withheld points lost relative to A or B, including losses
  offset by gains elsewhere. Any loss disqualifies C.
- No increase in missing path samples or abrupt vehicle steps, no newly
  blocked route or broken wall, and no new validation failures. Outside
  the intended correction and blend zones, verify unchanged heights.
- On real shadows, require at least one independently confirmed height
  defect to be resolved without creating a new confirmed defect on any
  audited route. If independent heights are unavailable, report visual
  and traversal evidence separately and withhold elevation sign-off.
  If only prediction succeeds, keep the result as an
  artist review queue. If B and C have equivalent recovery and C has no
  demonstrated safety advantage, prefer B only if it independently clears
  the same baseline and safety gates. Otherwise retain A.

Deliver a per-block scorecard, replay instructions and a short list of
the highest-impact failures. Follow the [visual review skill](../.claude/skills/human-visual-review/SKILL.md).
Pair each frame with a direct map pin, matched clean capture and checkerboard
on by default. Keep diagnostics separate from neutral views. Blind judges
to build and confidence. Lock AI predictions before any human votes.
Report human and AI outcomes separately. No production rollout or change
to grading policy is part of this experiment.
