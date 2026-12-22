# Models

We choose the best model for each task: the one that does the job well at
a cost the whole world can bear. Work repeated for every building or other
piece of the world is weighed across the whole world before a model is
chosen. Models change: re-test a choice when a new one appears
([SHOOTOUTS.md](SHOOTOUTS.md)), and record the result in
[model-notes/](model-notes/README.md).

| Task | Model | Since | Basis |
|---|---|---|---|
| Describing a building from photos | Fable | 2026-11-25 | The user's choice ([note](model-notes/2026-11-25-role-models.md)) |
| Writing a building's look and suggesting missing catalogue values | DeepSeek V4.1 Flash (`deepseek/deepseek-v4.1-flash`) | 2026-12-13 | Owner's choice after the 64-building comparison. $0.49 total via Gateway, 1,005 of 1,584 known choices agreed with the catalogue. See [LOOKS.md](LOOKS.md) for batch routing and review. |
| Suggesting purposes for unresolved wall spans | Gemini Helium (`google/gemini-helium`, low effort) | 2026-12-21 | [Optional photo review](MAPPED_WALLS.md#optional-photo-review). The build uses only accepted decisions. |
| Modelling a hero building | Opus | 2026-11-26 | The user's choice ([note](model-notes/2026-11-26-building-models.md)) |
| Judgement, design, review, hard debugging | Opus or Fable | 2026-12-09 | The user's choice ([note](model-notes/2026-12-09-model-per-task.md)) |
| Routine and high-volume mechanical work | Sonnet | 2026-12-09 | Same note |
| Lookups and formatting | Haiku | 2026-12-09 | Same note |

Not settled:

- **Automatically assigning wall purposes.** In the
  [39-span comparison](model-notes/2026-12-20-wall-purpose-helium.md),
  Helium at [low effort](LEARNINGS.md#an-empty-reply-and-an-unknown-answer-are-different-outcomes)
  cost $0.67 for 33 suggestions and six explicit unknowns. Flash cost
  $0.24. Astra's included subscription usage was worth $5.97 at API
  rates. One installation reversed the order of Helium and Astra by
  owner agreement. Use these suggestions for review. The study leaves
  the choice of an automatic classifier open.
- **Judging a game view against a photo.** No model can clear a view on
  its own yet ([note](model-notes/2026-11-15-visual-judges.md)).
- **DeepSeek 4.1 Flash.** Named on 2026-11-26 for modelling as many
  buildings as affordable, and one of five models in the catalogue-pick
  test of 2026-11-28, where four of the five gave valid picks but too few
  were marked to rank quality
  ([note](model-notes/2026-11-28-catalogue-pick.md)). It is not in use.
