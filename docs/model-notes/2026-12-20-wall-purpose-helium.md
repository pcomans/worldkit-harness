# Can Helium suggest a wall’s purpose at lower cost?

20 December 2026 · Supersedes the [two-model comparison](2026-12-20-wall-purpose-paired.md)
for a single pass. The earlier study remains the test of repeatability.

**Helium returned usable suggestions for $0.67. Keep the primary purpose
open when the physical evidence is ambiguous.** In three cases every
model expressed high confidence and each gave the wall a different job.
On two of those, all three even agreed about its shape.

## Same observations, one answer per span

We took the same 39 unresolved spans in 33 connected structures. Each
reader had to locate the marked wall, give its visible form, choose its
main purpose or abstain, and report confidence, a supporting view, a
limitation and four sightlines. The fuller guide describes physical cues
that distinguish similar uses.

Before requesting Helium we fixed the first fuller-guide reading from
each of the two earlier models. We already knew the earlier results.
All readers had the same 39 plans, map facts, 64 earlier view entries and
156 oblique views looking in four compass directions. We withheld the
game, prior judgments and independent project records.

* `gpt-6.3-astra` used Codex at high effort. Agents could reopen files.
* `deepseek/deepseek-v4.1-flash` used Vercel AI Gateway at high effort.
* `google/gemini-helium` used the same Gateway endpoint through Vertex AI.
  We compared its six requests with Flash byte for byte after accounting
  for the model and reasoning fields.

The first Helium request at high effort used all 32,768 output tokens for reasoning,
leaving no answer for seven spans. We stopped there. That cost $0.33.
The [Gateway reasoning table](https://vercel.com/docs/ai-gateway/models-and-providers/reasoning)
describes a distinct low setting for Gemini. We used that setting through
`reasoning.effort` and kept the same output limit. With the same
56,193 input tokens Helium used 2,794 reasoning tokens and delivered
1,484 answer tokens. We continued at low effort for the other five groups.
All 39 Helium records passed the original format and view checks. No
judgment was repeated. **Total Helium spend was $1.00** including the
empty response.

## What the readings tell us

The clear column counts self-reported identifications of the exact span.
The high column counts high confidence in the proposed use. The two reviewers agreed on only 12 of
the 33 spans where the owner suggested a use. The owner had seen earlier
Flash suggestions. These are measures of agreement.

| Reader | Named | Unknown | Clear | High | Owner match / 33 | Prior review match / 39 | Pass cost |
|---|---:|---:|---:|---:|---:|---:|---:|
| Astra | 38 | 1 | 33 | 15 | 12 | 20 | $5.97 |
| Flash | 39 | 0 | 27 | 7 | 11 | 15 | $0.24 |
| Helium | 33 | 6 | 27 | 16 | 13 | 15 | $0.67 |

Helium and Astra agreed on a named use on 17 spans. Flash and Astra
agreed on nine. Helium left six spans open. Of its 16 high-confidence
answers, six matched the earlier visual review and nine matched the
14 available owner judgments.

One installation supplied six of Helium’s 13 matches with the owner.
All six parts appeared in one request. Helium returned just two distinct
answers for the six, although the sightline notes varied. It called the
run a divider and Astra called it seating. Excluding that installation,
Astra matched 12 of the other 27 owner calls, Helium seven and Flash five.
We kept those six parts in the table.

We also withheld each of the 17 previously identified groups in turn.
Compared with Astra, Helium matched between five fewer and three more
owner judgments, and two to nine fewer earlier visual judgments. A new
site could change the ordering. The single Helium pass cannot establish
stability or calibrate confidence.

## Cost and time

We valued the Codex readers’ usage at [standard API rates](https://developers.openai.com/api/docs/models/gpt-6.3-astra)
including cached input. Their sessions reported included access. Flash
and Helium costs are the Gateway ledger charges for six completed requests
each. The table below shows the cost if every input were uncached. Output
includes reasoning. Elapsed time runs from first launch to final answer.
The earlier readings were interleaved with other work. Helium ran serially.

| Reader | Input | Of which cached | Output | Elapsed | Uncached list |
|---|---:|---:|---:|---:|---:|
| Astra usage | 6,145,289 | 5,745,325 | 11,758 | 3269 s | $49.63 |
| Flash usage | 235,495 | 15,360 | 142,286 | 1071 s | $0.24 |
| Helium usage | 344,026 | 0 | 20,457 | 195 s | $0.67 |

The routes differ in how they handle images, reuse context and budget
reasoning. The cost comparison applies to those workflows. The private
study keeps the unsuccessful request under `azimuth/helium`, and the
completed [Helium](https://vercel.com/ai-gateway/models/google/gemini-helium)
receipts and matched analysis under `azimuth/helium_low`. No judgments
changed a build. Retest on fresh installations with independently
verified uses when the model, route or task changes.
