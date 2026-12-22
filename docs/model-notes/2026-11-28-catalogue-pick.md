# Configuring a building from photos by picking from a catalogue (2026-11-28)

**Date:** 2026-11-28. **Job:** look at the street photos and the outlined
aerial of one ordinary building and configure it by picking values from a
fixed catalogue: the "configured" rung of the owner's proposed fidelity ladder
(ROADMAP.md, Buildings, The fidelity ladder). Nothing was built from the
picks; this tests the picking only.

The raw results (photos as sent, every call's record, the blind pages, the
owner's marks) are in the lead's data folder, in the shootout folder of
2026-11-28 named for the catalogue pick. All figures below were measured by
the run's author and recomputed for this note from the per-call records,
unless marked otherwise.

## How it was set up

- **Buildings.** 16 ordinary downtown buildings in San Francisco, two of each
  of 8 kinds (glass tower, older masonry office, mid-rise, hotel,
  residential tower, parking structure, low commercial, old warehouse),
  drawn in a seeded order from the map's tags; landmarks left out. A seeded
  coin flip put one of each pair in set A, from which the catalogue was
  written, and the other in set B, held back. The hotel pair was dropped
  (its held-back building could not be photographed without opening
  browser windows on the owner's screen), so the test ran on **14 buildings, 7 and 7** [read, the
  set's record].
- **Inputs per building:** 3 to 5 public street-level photos and one
  top-down aerial with the map outline drawn in red, 4 to 6 images, long
  edge at most 1568 px, metadata stripped; the model was told the target
  only as "target-building" and as the outlined one [measured].
- **The catalogue** (version 1.1), written by a Fable agent from set A
  only: 18 parameters, `family` first (10 families by era and
  construction), three zones (base, body, top), a "second part" block, and
  two answers allowed everywhere, `cannot_tell` and `missing` with a
  sentence [read].
- **Models and route**, all through one AI gateway, each pinned to one
  provider with no fallback; every call returned the requested id
  [measured]:
  `anthropic/claude-opus-5.5` and `anthropic/claude-sonnet-5.5` (served by
  Anthropic), `moonshotai/kimi-k3`, `deepseek/deepseek-v4.1-flash` (the
  gateway's id; its bundled provider served the 10/17 snapshot, read from
  its docs) and `zai/glm-5.3-flash` (served by the gateway's bundled
  provider).
- **Settings, the same for all:** reasoning effort `high`, `max_tokens`
  64000, no temperature, no streaming, no response schema (following the
  format was part of the test); one fixed prompt (the task, the rules, the
  catalogue and the answer format as JSON), the same images in the same
  order [read and measured].
- **Twice each:** 14 buildings × 5 models × 2 = 140 calls, one at a time,
  1 h 25 min; 140 answered, none cut off, no halts, no retries [measured].
  The shootout rules ask for three repeats (SHOOTOUTS.md, Rules of a fair
  shootout, 7); this run made two.
- **Judging:** blind, by the owner, on a page with the runs as shuffled
  letters, marking only what is **obviously wrong**; unmarked means "fine
  or cannot tell". There is **no answer key**.

## The numbers

| Model | Valid picks | Same answer in both runs | Family the same in both runs | Cost per building | Median seconds | Mean reasoning tokens | Owner's marks |
|---|---|---|---|---|---|---|---|
| Opus 5.5 | 27 / 28 | 91 % | 14 / 14 | $0.115 | 17 | 972 | 1 |
| Sonnet 5.5 | 28 / 28 | 92 % | 13 / 14 | $0.048 | 5 | 63 (0 on 26 of 28 calls) | 0 |
| Kimi K3 | 28 / 28 | 80 % | 13 / 14 | $0.079 | 36 | 3,411 | 2 |
| DeepSeek V4.1 Flash | 28 / 28 | 86 % | 12 / 14 | $0.014 | 96 | 21,590 | 2 |
| GLM 5.3 Flash | 22 / 28 | 74 % | 13 / 14 | $0.002 | 13 | 1,912 | 2 |

- **Valid picks** [measured]: GLM's six invalid answers all wrapped the JSON
  in a code fence; two of them also invented a value (a colour `red`, a
  colour `dark_tinted`) and one put a note where none is allowed. Opus's one
  invalid answer gave a parameter the wrong structure.
- **Same answer in both runs** is the share of cells where both runs gave
  an ordinary value and the values match, `same_as_body` resolved first
  [measured by the run's comparison script; a simpler recount for this note,
  leaving out the second-part block, came within one point for every model].
- **Cost per building** is the mean cost of one call [measured]. It is not
  like for like: most of the prompt tokens of DeepSeek, GLM and Kimi were
  served from their providers' caches (DeepSeek 309,248 of 367,380), and
  none of Opus's or Sonnet's.
- **Family across all ten runs** [measured]: all ten agree on 9 of the 14
  buildings and nine of ten on two more; one splits eight to two; the two
  parking structures split three ways (six, three and one; five, three and
  two).
- **The owner's marks** [measured from his marks file]: 7 marks in all, on 2
  of the 14 buildings; no building was ticked as looked over, so whether he
  went through the other twelve is not recorded. Two of the marks (a body
  colour on the glass tower with a granite wing) the lead reads as right
  for the tower, the photos showing mostly the wing [the lead's reading].

## What we learned

- **The owner's marks are too few to rank the models.** Seven marks over
  two buildings separate no one; the table above ranks consistency, cost and
  time, not quality.
- **The same effort setting gave very different thinking.** At `high`,
  Sonnet 5.5 made 26 of its 28 picks with no reasoning tokens; a probe at
  `xhigh` on one building made it think (1,976 tokens), and a probe through
  Anthropic's own setting at `high` still gave none [measured]. DeepSeek
  used about 21,600 reasoning tokens a call (11,825 to 34,839),
  and one answer ran to 35,508 completion tokens, past the 32,000 limit
  the run first had [measured]. The thinking a model does is a result to
  record per call, not a setting to assume.
- **The model that answered fastest and agreed with itself most was the
  one that did not think.** That says nothing yet about whether it was
  right (below).
- **Four buildings showed the test's own limits** (LEARNINGS.md, Content,
  review and test method): a tower with a differently clad wing and a
  building of two differently coloured halves, where picks split by which
  part a model looked at; a parking structure whose outline is the podium
  of an office tower, where 7 of the 10 runs took the family from the
  tower [measured]; and the held-back two-level garage with open decks,
  for which the families had no clear home (their author expected that)
  and whose picks split five, three and two. At least three of the 14 (the
  tower with the wing, the two halves, the garage under the tower) are
  faults of the test, not of the models [the lead's count].

## What cannot be concluded

- **Which model picks best.** There is no answer key, and the owner's marks
  cover two buildings.
- **Accuracy from agreement.** Agreement with itself is consistency, not
  accuracy; agreement between models is not correctness either
  (LEARNINGS.md, A consistency check cannot see a consistent mistake). On the
  glass tower with the granite wing, nine of ten runs and the catalogue
  author's own reference pick called it late modern, and a public
  skyscraper database calls it Postmodernist [read by a fetch agent;
  not checked here].
- **Anything general from 14 buildings** in one downtown, at least three of
  them with faults in the test itself.
- **Whether the families predict the other picks** (the catalogue's
  defaults table): its "seen" values for set A come from the catalogue
  author's own picks of the same buildings, so the measure is partly
  circular, and it was not analysed.

**Re-test when** the catalogue's next version exists (PHP-10), buildings are segmented into parts before picking, a new model
release, or a few months passing, whichever comes first. The rerun should
tell the picker which building is meant by storeys and footprint size as
well as the outline, record reasoning tokens per call, and give the judge
a page built for marking obvious errors.
