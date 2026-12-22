# Model notes

Dated field notes on which AI models do well at which harness job.

This folder sits beside the harness, not inside its rules. Model abilities
change every few months: new models appear, prices move, old ones are
retired. The harness's rules and skills name no model for a role and point
here, and the reader picks with the latest note in hand
([2026-11-25-role-models.md](2026-11-25-role-models.md) records an earlier
choice per role).

How a fair comparison is run, and the list of candidate models, is in
[SHOOTOUTS.md](../SHOOTOUTS.md). This folder holds what came out of the
runs: what we learned, in our own words and numbers.

## What a note says

Each note covers one job and one run (or a few runs of the same set). It
says:

- **the date** of the run;
- **the job**, exactly as the models were asked to do it;
- **the models**, by the exact ids that were called, and the route
  (which service, which settings);
- **how it was set up**: the cases, who labelled them, how many runs per
  case, what was scored and how;
- **the numbers**;
- **what we learned**;
- **what cannot be concluded** from it;
- **re-test when**: a new model release, a change to the job or its
  prompt, or a few months passing, whichever comes first.

## Rules for notes

- **A note is never edited to look current.** Fix a typo or a wrong
  number, and say so at the end of the note. Do not change its findings
  because a newer model came out.
- **A newer note supersedes an older one and says so** at its top
  ("supersedes 2026-11-15-visual-judges"). Mark the older one superseded
  in the index below; leave its text alone.
- **Hypotheses are labelled as hypotheses.** An idea we have not tested
  goes under a heading that says "hypothesis", with the experiment that
  would test it.
- **Raw results stay outside the repository**, with the place's data:
  model answers, images, labels, logs, scripts and keys. A note records
  only our own numbers and conclusions, and where the raw results are
  kept.
- **No long quotes of model answers**, no images, no names of labellers
  beyond "the owner" or "the labeller".

## Index

| Date | Job | One-line finding | Status |
|---|---|---|---|
| 2026-12-20 | Wall purpose in one pass | [Helium, Astra and Flash](2026-12-20-wall-purpose-helium.md). Helium returned 33 suggestions and six unknowns for $0.67. One installation changed the ranking by owner agreement. | exploratory |
| 2026-12-20 | Inferring the purpose of a mapped wall | [Astra and Flash on the same views](2026-12-20-wall-purpose-paired.md). With expanded definitions, Astra repeated a purpose on 34 of 39 spans and Flash on 13. They matched 12 and 11 of the owner's 33 tentative calls. | [superseded for one pass](2026-12-20-wall-purpose-helium.md), repeat study retained |
| 2026-12-20 | Recognising wall purpose from a plan and photos | [DeepSeek V4.1 Flash](2026-12-20-wall-purpose.md) proposed 38 uses for 39 unresolved spans. Thirteen agreed with an earlier visual review. | [superseded](2026-12-20-wall-purpose-paired.md) |
| 2026-12-15 | Building looks with Gemini Decision 2 | [Catalogue 1.6 trial](2026-12-15-decision-2.md) passed 3 of 14 buildings, with no recoveries in 11 retries. Two previewed successfully. | current |
| 2026-11-28 | Configuring a building from photos by picking from a catalogue | Five models, twice each on 14 buildings: four gave valid picks in 27 or 28 of 28 calls, one in 22; each agreed with itself on 74 to 92 % of cells; the owner's 7 marks are too few to rank quality; the same effort setting gave from no thinking to about 21,600 reasoning tokens a call. [Note](2026-11-28-catalogue-pick.md) | current |
| 2026-11-26 | Making buildings | The owner's choice: a strong model describes; a cheap model may model background buildings, rebuilt whole later; Opus models the first hero; re-test cheap models as they change. [Note](2026-11-26-building-models.md) | current |
| 2026-11-25 | Every role | The owner's choice: Fable for describing a building from photos, Opus for every other role. [Note](2026-11-25-role-models.md) | current |
| 2026-11-15 | Visual QA (a): judge a matched game view against a photo | Models catch large missing or wrong-sized objects but none saw the ground-shape faults; no model can clear a view on its own yet. [Note](2026-11-15-visual-judges.md) | current |

An earlier dry run on unmatched views (2026-11-14, 27 cases, 11 models)
is summarised in [SHOOTOUTS.md](../SHOOTOUTS.md), section 6.3. It came
before matched views and was not written up as a note here.
