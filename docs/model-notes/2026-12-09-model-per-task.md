# The model for each task outside the roles (2026-12-09)

**Date:** 2026-12-09. **Job:** agents the lead starts that are not one of the
roles in `.claude/agents/` (audits, research, fixes, measurements). A
decision by the owner, not a run.

**The choice.** Pick the model for the task:

- **Opus or Fable** for judgement, design, review and hard debugging.
- **Sonnet** for routine and high-volume mechanical work: reading and
  updating tickets, sorting, checking lists, simple code. The owner: "if
  it's just looking at tickets, Sonnet is enough".
- **Haiku** for lookups and formatting.

**Why.** "Opus is expensive. Fable is expensive." (the owner). A ticket
audit left on the lead's model (Opus) cut its input short to save tokens;
on Sonnet the same job can afford to open every ticket. Anthropic's own
guidance compares models per finished task, not per token
(platform.claude.com, "Optimizing for cost and intelligence"): a cheap
model whose work must be redone costs more.

**What cannot be concluded.** No run compared models on these tasks. The
2026-11-28 catalogue test (Sonnet as consistent as Opus at under half the
cost, on picking answers) is the nearest evidence.

**Re-test when** a new model release, or a task's results come back wrong
on the cheaper model.
