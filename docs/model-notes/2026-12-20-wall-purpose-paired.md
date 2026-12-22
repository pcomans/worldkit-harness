# Can a model infer what a wall does?

20 December 2026 · Supersedes the [single Flash run](2026-12-20-wall-purpose.md).

**Use the suggestions for review. Leave unresolved purposes open in the
build.** Astra repeated its choice much more often. Neither model showed
an improvement in agreement with the owner's first impressions. Even
where the models agreed on the shape, they could disagree about its use.

## What the readers saw

We kept all 39 unclassified spans
from the first study, covering 38 mapped ways in 33 connected structures.
For each span we kept the marked plan,
mapped tags, neighbours and original dated views. We added four oblique
aerial views looking north, east, south and west towards the midpoint.
Sixteen spans also had street photos. The other 23 had aerial views only.
The four directions show the same provider's 3D representation.

Each reader had to locate the marked span, describe its visible form,
choose one primary purpose or abstain, identify the strongest view or
map evidence, and report confidence, limitations and sightlines. The
short guide defined each use. The fuller guide added physical cues and
reasons to distinguish similar uses. Neither reader saw the game, fitted
heights, previous suggestions, owner feedback or project records.

We grouped spans sharing pictures or a connected structure into the same
batch. Each model read six batches three times per guide, giving **234
judgments per model**. We verified the same files, image bytes, questions,
case order and answer fields. Each pass included 39 plans, 64 original
view entries and 156 new views. We froze the answers before comparing them.

* `gpt-6.3-astra` ran at high effort in fresh Codex sessions. The agents
  could reopen images. All 36 submitted batches passed the format checks.
* `deepseek/deepseek-v4.1-flash` ran at high effort with inline images
  through Vercel AI Gateway, a JSON schema and a 32,768 token reply limit.
  We resubmitted three interrupted requests with identical bodies and no
  answer in hand. Of 36 completed batches, 35 passed every format check.
  One limitation used 17 words where 16 were allowed. We kept it verbatim.
  Excluding that span on both sides left the counts of unanimous purposes
  and matches to the owner unchanged.

Both routes requested high effort. Image handling, system instructions
and the amount of reasoning the models actually used can differ.
Collection took 57 minutes for Astra and 27 for Flash with staggered
starts. The [usage correction](#usage-correction)
below covers all six passes for each model.

## Consistency and agreement

A proposal needs two of three readings to name the same purpose. We
counted a majority of unknowns separately from three different answers.
Unanimity requires three identical named uses. The clear column counts
unanimous spans where all three also said they located the target clearly.

| Model and guide | Proposed / 39 | Unknown | Split | Unanimous | Also clear | Owner match / 33 | Prior review match / 39 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Astra, short | 38 | 1 | 0 | 36 | 28 | 12 | 19 |
| Flash, short | 38 | 0 | 1 | 18 | 8 | 12 | 15 |
| Astra, fuller | 38 | 1 | 0 | 34 | 29 | 12 | 20 |
| Flash, fuller | 35 | 0 | 4 | 13 | 6 | 11 | 16 |

The owner saw the original Flash suggestions and marked six cases
uncertain. The owner and the earlier visual reviewer agreed on just 12 of
the other 33. Neither supplies ground truth. The original Flash run matched
14 of those 33. With the fuller guide the new Flash majority gained one
match and lost four. Effort, batching, repetition and imagery changed
together, so the effect of the extra angles remains unknown.

Across both guides, all six readings repeated one named use on 32 spans
for Astra and seven for Flash. All twelve agreed on four. With the fuller
guide the models named the same purpose on 12 spans, different purposes
on 22 and lacked a proposal from at least one model on five. Seven of the
22 disagreements involved the same majority description of visible form.
Flash proposed ten retaining walls. Astra proposed none. On three spans
both prior reviewers had identified as screens, none of the 18 fuller-guide
readings chose that purpose.

## How much did one site matter?

With the fuller guide, five spans matched the owner for both models,
seven for Astra alone and six for Flash alone. All six Flash-only matches
were parts of one installation. Astra called each a seat and Flash called
each a divider. A ledge can do both jobs.

As an exploratory check we joined spans sharing images, connected
structures or a documented project into 17 groups. Leaving out one group
at a time, Astra had 16 to 22 more unanimous spans. Its advantage in owner
matches ranged from one fewer to seven more. The consistency difference
survived this check. The ordering by owner agreement did not.

## Hypothesis for a new site

We may be able to choose a useful wall profile before we know its primary
use. On fresh sites, ask for observable features such as a reachable ledge,
an opaque face or a change of grade on opposite sides. Check those against
independent views of the exact span. Compare the resulting profiles with
ones chosen from a purpose alone in the same playable world.

The private wall study retains the design and file manifests under
`azimuth/protocol` and `azimuth/ledger`, with frozen decisions, receipts
and checks in `azimuth/results` and `azimuth/matched`. Retest when the
evidence, instructions, route or model changes.

## Usage correction

On 20 December 2026 we recovered the Codex token counters and confirmed
the last Flash receipt against the Gateway ledger. The earlier total for
Flash already included that receipt. The answers and scores are unchanged.

* **Astra** used 2,401,666 uncached input, 36,700,562 cached input and
  70,418 output tokens across the 36 Codex sessions. At the
  [standard API rates](https://developers.openai.com/api/docs/models/gpt-6.3-astra)
  of $8, $0.40 and $40 per million respectively, that represents **$36.71**
  of usage. The sessions reported included access. These counters alone
  cannot establish an extra subscription charge.
* **Flash** used 1,405,320 input and 855,004 output tokens on completed
  requests. At uncached list rates that would cost about $1.45. The
  Gateway ledger confirmed $1.191 billed for the 36 replies and $0.084
  for two interruptions, **$1.28** in total after rounding. The third
  interrupted transfer had no billed entry.

Per pass over all 39 spans, that averages $6.12 in API-equivalent usage
for Astra and $0.21 billed for Flash. The Codex agents repeatedly read
context while opening images. A single inline request would have a
different token count. The comparison cannot price that alternative.
