# Landing research in WorldKit

Can someone build the place in the ordinary way and get the improvement
we saw in the experiment?

## Keep the result reproducible

The most useful thing to leave the next person is the exact build people
judged. Keep enough of its inputs, code revision, settings and views to
replay it, including any work that happened after the builder finished.
Private data stays with the experiment. A short account of what worked,
what regressed and what we still cannot tell belongs with the code.

The wall trial is a good example. The player saw connected walls **and**
reshaped ground. It mattered where the wall met the slope, where a ramp
cut through it and which deck carried it. An early attempt to integrate
just the wall fit left the old slope in place. A test that counted
installed walls could have passed.

## Give the ordinary build the same capability

Use the working method as the starting point. Let the experiment and the
builder share one implementation. Keep the evidence a real build can
obtain separate from reference geometry used to judge it. The player
needs the fitted world. Alternative fits, scoring and comparison views
can stay in research.

When a refactor would obscure a change in behaviour, separating the two
makes each claim easier to review. In the wall work the first pull
request asks whether the same inputs still produce the same world and
verdict. The second asks whether the regular build reproduces the
reviewed result.

## Two comparisons answer different questions

| Compare the regular build with | What it tells us |
| --- | --- |
| The previous regular build | What improved, what got worse and whether anything unrelated changed |
| The reviewed experiment on the same inputs | What survived the move into the pipeline and what was lost |

Look at what the game actually loads, including collision and neighbouring
ground. Matched camera views make differences legible. Dated imagery helps
decide which version is closer to the place. An exact replay can still
reproduce a defect.

Explain differences where they first arise. A missing input, a deliberate
change and a failed check call for different decisions. Leave the evidence
that lets the next person tell them apart.

See [build comparisons](PRACTICES.md#changing-what-a-build-draws) and
[visual review](../.claude/skills/human-visual-review/SKILL.md).
