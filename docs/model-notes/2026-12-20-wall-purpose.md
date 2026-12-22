# What is this wall for?

20 December 2026 · Exploratory run with DeepSeek V4.1 Flash

**Keep these suggestions in review.** Flash proposed a use for 38 of 39
spans, but only 13 proposals agreed with the earlier visual review.
The owner had already judged one wall's use and another's appearance.
Flash missed both. No proposal changed the fit or the playable world.

## Materials and method

We took every unresolved part
in one surveyed build. The 39 parts covered 38 mapped ways in 33
connected structures. The private study retained the original map,
predictions, imagery and review labels.

Each call received a plan with one span marked, mapped tags, adjoining
features and one to four dated photographs or aerial views. Forty
distinct captures served 64 times across the cases. The model saw
neither the game view nor the fitted heights, previous judgments or
comments. It had to identify the target, choose a single primary use or
abstain, describe visible form separately, cite a view or the map, and
give its confidence and the main limitation.

The run used `deepseek/deepseek-v4.1-flash` through Vercel AI Gateway
with low reasoning effort, a strict JSON schema and a 2,600 token reply
limit. All 39 calls passed the response checks on the first attempt.
From the first request to the last response took 148 seconds. Receipts
totalled 103,703 input tokens, 80,034 output tokens and $0.1224.
We made one call per span. Repeatability remains unmeasured.

## Where the proposals differed

We froze the answers before comparing primary uses with the earlier
visual review, including its recorded amendments.

| Evidence supplied | Spans | Same use | Different use | Flash abstained |
|---|---:|---:|---:|---:|
| Aerial views only | 23 | 6 | 17 | 0 |
| Aerial and street views | 16 | 7 | 8 | 1 |
| All | 39 | 13 | 25 | 1 |

Street views covered different subjects and sometimes showed only part
of the span. This split cannot isolate the effect of adding a photo.
The earlier reviewer had access to additional context. The two passes
shared a vocabulary and some views. Agreement here measures consistency
between interpretations. The correct use can still be uncertain.

* Flash described 35 shapes as low walls. It proposed no seats. It
  classified four of the six spans previously judged to be seats as
  planting edges, including a broad ledge the owner identified as seating.
* Flash labelled twelve spans as retaining walls. These included all
  three the reviewer identified as retaining. On a long boundary the
  owner saw a tall screen in the street view. Flash described a low
  retaining wall. It cited the aerial view and the adjoining parking
  lot, neither of which established a change in grade at that spot.
* The model reported medium confidence on 31 cases and low on eight.
  None of the seven low-confidence proposals agreed with the review.
  Discarding those seven still leaves 18 disagreements among 31.

## Hypothesis for a repeat

Some errors may start with identifying the wrong surface in the photo.
For a new set of structures, hold the model, plan and photos fixed and
compare the same question with and without a verified marker on the
photographed span. Score target identification, visible form and purpose
separately. Keep adjacent spans together when separating development
and evaluation sites.

The private wall study stores the prompt, schema and frozen request
hashes under `flash/protocol`. The batch manifest, receipts, locked
answers and later review decisions stay alongside them. Retest when
the evidence, question or model changes.
