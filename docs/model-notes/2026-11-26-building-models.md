# The models for making buildings (2026-11-26)

**Date:** 2026-11-26. **Job:** describing buildings from dated photos,
writing building files, and the tiers of the plan for buildings
([REFINING.md](../REFINING.md), The plan for buildings). Decisions by the
owner, not a run.

**His words** on the tiers: "1. Most buildings get a procedural roof, doors
and windows, depending on their type. 2. We model as many buildings as we
can afford with DeepSeek 4.1 flash. 3. We model hero buildings with Opus.
Ideally the procedural buildings and opus buildings can pull from the same
source of windows, doors, roofs. DeepSeek can fine tune building families
that opus made. We never reuse DeepSeek assets across buildings, since they
are lower quality."

**Today's choices.**

- **Describing** a building from its photos: a strong model, always (his
  answer on a question card: "Strong describes, cheap may model"). Today
  that is Fable ([2026-11-25-role-models.md](2026-11-25-role-models.md)).
- **Modelling background buildings** (writing their building files): a
  cheap model may, the file rebuilt whole later by a better one.
- **The first hero building** (the Ferry Building, San Francisco): Opus.
  His words: "Model the ferry building with Opus, like Treasure Island. We
  will use cheap models later."
- **Do not underestimate cheaper models.** His words: "don't underestimate
  cheaper models, they are maybe eighty-five percent as smart as you". A
  design is not argued down because a cheap model could not manage it
  without a current measurement.

**Why.** The earlier project measured cheaper models weakest at reading
photos and, when modelling from a description, close on checklists but
losing most blind pairs on broken geometry
([LEARNINGS.md](../LEARNINGS.md), Cheaper models were weakest at reading
photos). No run here compared models for these jobs.

**What cannot be concluded.** Which cheap model is good enough to model
background buildings in this harness's format: none has been tried on it.

**Hypothesis, and the test that would settle it.** Writing a building file
from a description beats writing it straight from the photos. Test on two
ordinary buildings once the format is wired into the build: "brief, then
file" against "file from photos", judged blind by the owner.

**Re-test when** a new model release (a cheap one especially), a change to
the format or the job, or a few months passing, whichever comes first.
