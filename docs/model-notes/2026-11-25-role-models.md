# The model for each role (2026-11-25)

**Date:** 2026-11-25. **Job:** every role in `.claude/agents/`. A decision
by the owner, not a run.

**The choice.** `wk-building-description` (describing a building's form
from its dated photos) runs on Fable; every other role runs on Opus. The
role files' `model` field carries it.

**Why.** In an earlier project, descriptions written first (on Fable, with
the footprint's sizes given) were the one input the owner preferred blind on
both test buildings, and removed repeated form errors; that project ran
every other role on Opus. docs/LEARNINGS.md (Give a describer the
footprint) has the numbers. No run here compared models for these roles.

**What cannot be concluded.** That Fable describes better than Opus: the
earlier test compared describing first against not describing, not the two
models.

**Re-test when** a new model release, a change to a role's job, or a few
months passing, whichever comes first.
