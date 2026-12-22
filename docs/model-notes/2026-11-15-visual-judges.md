# 2026-11-15: models as visual judges of a matched view

Status: current. Supersedes nothing. Run on 2026-11-15; written the same day.

## The job

Visual QA (a), match to photo ([SHOOTOUTS.md](../SHOOTOUTS.md), 6.4). A
model gets, for one place in the game world:

1. a picture from the game;
2. a dated real-world picture, with the game camera put at its position,
   heading and field of view (a matched view). In 20 cases the picture is
   an angled view from above taken from 3D map imagery; in 5 it is a
   street-level photo;
3. a sheet from above, north up: the game on one side, an aerial photo on
   the other, with the camera and its view drawn on both;
4. a three-part stage text: what is judged (the shape and position of the
   ground, roads and paths, building boxes and structures, at ordinary play
   distance), what is not judged yet (markings, colour, materials, small
   objects, plants, light), and what is known to be missing (bridges,
   tunnels, retaining walls, roof shapes, steps, small objects, roads under
   construction).

It answers pass, send back or can't judge, with the main thing wrong in
one or two sentences, optional notes, and optionally one box on the game
picture. The answer is compared with one human labeller's verdict (the
owner's) on the same case.

## How it was set up

- **Cases:** 25 matched cases, c01 to c25, chosen from the suspect
  finder's lists on one test place. The owner labelled all 25 before the
  run: 11 pass, 12 send back, 2 can't judge.
- **Scored:** 22 cases (11 pass, 11 send back). c11 was left out because
  the owner's only reason was something on the known-missing list (the map
  draws it as a bridge). c06 and c14, which the owner could not judge,
  are reported apart. A model's send-back whose only reason is on the
  known-missing list is also left out for that model (this happened once:
  gpt-6.1-terra on c17, so it is scored on 21).
- **Runs:** one run per model per case: 250 answers. Models do not answer
  the same way twice; this run does not show how much they vary.
- **Route:** the Vercel AI Gateway, its OpenAI-style chat endpoint. Each
  call sent only the model id, the message (the three images as PNG,
  metadata stripped, not resized, and the text) and an output limit of
  16,000 tokens. No temperature and no reasoning setting were sent, so
  each provider's defaults applied. A call with an empty or unreadable
  reply was tried again, at most twice.
- **The same prompt for every model**, written before the run and not
  tuned per model.
- **Same reason and second looks:** whether a model's send-back named
  the owner's problem (same, partly, different), and whether a send-back
  of a case the owner passed shows a real difference, were judged by the
  run's agent (Claude Opus 5.5, itself one of the judged models), from
  the pictures, with the model names hidden. These are judgments, not
  measurements.
- **Raw results** (the prompt as sent, every answer, the scoring script,
  the logs) are kept with the place's data, outside the repository, under
  `shootouts/visual-qa-match/batches/2026-11-14-suspects-25/judges/2026-11-15/`.

## The numbers

"Caught": the owner sent the case back and so did the model. "Same
reason": of those catches, how many named the owner's problem (same /
partly / different). "False send-backs": cases the owner passed that the
model sent back. Cost is at the gateway's charge, retries included.

| Model id as called | Agrees with owner | Owner's send-backs caught | Same reason (same / partly / different) | False send-backs (of 11 passes) | Cost per case | Median time |
|---|---|---|---|---|---|---|
| `google/gemini-4-carbon` | 16 / 22 | 9 / 11 | 5 / 1 / 3 | 4 | $0.0230 | 28.6 s |
| `anthropic/claude-opus-5.5` | 15 / 22 | 5 / 11 | 5 / 0 / 0 | 1 | $0.0286 | 10.1 s |
| `anthropic/claude-fable-5.2` | 15 / 22 | 5 / 11 | 5 / 0 / 0 | 1 | $0.0731 | 14.2 s |
| `anthropic/claude-haiku-5.5` | 15 / 22 | 6 / 11 | 1 / 3 / 2 | 2 | $0.0010 | 8.5 s |
| `deepseek/deepseek-v4.1-flash-1017` | 15 / 22 | 5 / 11 | 2 / 1 / 2 | 1 | $0.0040 | 21.0 s |
| `google/gemini-4-hydrogen` | 13 / 22 | 6 / 11 | 5 / 1 / 0 | 4 | $0.0593 | 26.8 s |
| `openai/gpt-6.1-terra` | 12 / 21 | 7 / 10 | 4 / 3 / 0 | 6 | $0.0070 | 12.2 s |
| `openai/gpt-6-luna` | 12 / 22 | 5 / 11 | 4 / 1 / 0 | 4 | $0.0009 | 13.0 s |
| `google/gemini-3.8-flash` | 10 / 22 | 6 / 11 | 4 / 0 / 2 | 7 | $0.0077 | 12.0 s |
| `openai/gpt-6.1-sol` | 10 / 22 | 7 / 11 | 5 / 0 / 2 | 8 | $0.0114 | 11.4 s |

The whole run cost $5.40, including a 20-call trial before it. Mean
agreement of one judge with another was 70%; of a judge with the owner,
61%.

With 22 cases, a difference of one to three cases between two models is
noise. Every agreement figure here would have a range of roughly ±20
points.

## What we learned

**(a) Models catch large missing or wrong-sized objects.** A missing
pool (c07) and a building box far too tall (c13) were sent back by all
ten models; a missing breakwater (c12), a missing harbour structure (c19)
and structures of the wrong height (c03) by nine of ten.

**(b) No model saw the ground-shape faults.** Three of the owner's
send-backs were about the shape of the ground itself:

- c24, ground spilling over the top of a building: all ten passed it.
- c20, a road raised on a wall: nine passed it; the one that sent it back
  (gemini-4-carbon) named something else.
- c23, the edge of a road climbing up the hillside where the real road
  is flat: nine passed
  it; the one that sent it back (deepseek-v4.1-flash-1017) named
  something else.

A fourth case, c15, mixed a drooping path with ground over roofs. Five
models sent it back, mostly for a missing raised structure at the same
spot (which is likely why the path droops); one mentioned buildings that
look buried, but only in its side notes. So faults of ground shape must be
carried by measured checks in the suspect finder ([SUSPECTS.md](../SUSPECTS.md):
ground against the survey, roads tilted across, buildings off the
ground), not by model judges. Whether the finder flagged these exact
spots is not checked in this note.

**(c) No model can clear a view as good on its own yet.** Every model
passed at least two of the owner's eleven send-backs; the best caught
nine. A model's pass is not enough to accept a view. A model's send-back
for a large object is worth looking at.

**(d) "Agreement" partly measures the labels.** Of 38 send-backs of cases
the owner passed, a second look found 28 showing a real difference, 4
invented, 5 unclear and 1 debatable. One case the owner passed (c08) was
sent back by eight models, seven of them read as real. Some of the owner's
passes were "good enough for now", not "matches the photo". A model that
compares faithfully loses agreement for it.

**(e) Not one of the 250 answers was "can't judge".** On c06, where the
owner could not judge because a shipping container blocked most of the
photo, nine models sent the view back and one passed it. One possible
cause: the prompt says the camera was matched, "so the two pictures
should show the same view", which may push models to always compare.
This is untested.

**(f) Two practical points.**

- `claude-opus-5.5` and `claude-fable-5.2` gave the same verdict on all 25
  cases, scored or not, with the same reason codes on every catch. Fable
  cost 2.6 times as much per case.
- `google/gemini-4-hydrogen` returned an empty answer four times, on
  three cases: it spent its whole 16,000-token output limit on reasoning
  and wrote nothing. Retries fixed it. Its cost per case includes them.
  It needs a reasoning or output setting before its next run.

## A working ranking

A first reading of one run on 22 cases, in tiers. It is not a result: one
to three cases of difference is noise. It weighs catches for the owner's
reason above raw agreement, because agreement here also rewards passing
and partly measures the labels (d).

**Tier 1.**

- `google/gemini-4-carbon` ($0.023 a case): caught the most (9 of 11), but
  three of the nine for other reasons than the owner's, and it raised more
  alarms (4 false send-backs, 3 of them read as real differences).
- `anthropic/claude-opus-5.5` ($0.029 a case): cautious. Every one of its
  five send-backs of the owner's send-backs was for the owner's reason, and
  it raised one false send-back (a real difference). But it missed six of
  eleven.

**Best cheap** (under $0.01 a case):

- `openai/gpt-6-luna` ($0.0009): four of its five catches for the owner's
  reason, one partly; all four of its false send-backs read as real
  differences.
- `openai/gpt-6.1-terra` ($0.0070): seven catches of ten, four for the
  owner's reason and three partly, the most of any model. But six false
  send-backs, two of them read as invented.

Both agree with the owner less often (12) than Haiku or DeepSeek (15),
because they send back more; their catches are more often for the right
reason.

**Same result or worse, for more money:**

- `anthropic/claude-fable-5.2` ($0.073): the same verdicts as Opus at 2.6
  times the price.
- `google/gemini-4-hydrogen` ($0.059): fewer catches (6 against 9) and
  lower agreement (13 against 16) than gemini-4-carbon at 2.6 times its
  price, and it needed retries.

**Not trustworthy yet for this job:**

- `anthropic/claude-haiku-5.5` ($0.0010): agreed often (15), but of its
  six catches only one was fully for the owner's reason (three partly, two
  different).
- `deepseek/deepseek-v4.1-flash-1017` ($0.0040): it passed 16 of 22. Ten of
  its fifteen agreements were passes (the same split as Opus), but of its
  five catches only two were fully for the owner's reason (one partly, two
  different), and it passed two faults nine of ten models caught (c03,
  c19). Its one false send-back read as invented.
- `openai/gpt-6.1-sol` ($0.011) and `google/gemini-3.8-flash` ($0.0077):
  sent back most of what the owner passed (8 and 7 of 11). Most of Sol's
  (7 of 8) read as real differences: it is strict, not wrong. But for a
  labeller who passes "good enough for now", it would send back views he
  accepts.

**Cost at this scale** is about $0.10 (Luna, Haiku) to $7 (Fable) per 100
cases. Quality decides; cost breaks ties.

## The owner's hypothesis (not a result)

**Hypothesis:** a stronger, pricier model (Opus, for example) is a more
prudent default than a very cheap one (DeepSeek Flash, for example),
because wrong answers, or right answers for the wrong reason, cause rework
that costs more than the per-call saving.

What this note supports:

- The cheap models' answers were less often right for the right reason.
  Opus's five catches were all for the owner's reason; DeepSeek Flash's
  were two of five, Haiku's one of six.

What it does not support or measure:

- It does not measure rework cost at all.
- In this run the cheap model in question did not ask for much
  unnecessary rework: DeepSeek Flash raised one false send-back. Its
  weakness was missing faults and giving other reasons, not false alarms.
- The models that would have caused the most unnecessary rework here
  were the ones that sent back most of what the owner passed: gpt-6.1-sol
  (8 of 11) and gemini-3.8-flash (7 of 11). One of them is not cheap.
- This was a judging job. Nothing here says anything about authoring jobs
  (buildings, terrain pieces, props), where a weak model's mistakes may
  cost more or less.

**An experiment that would test it:** on a larger set (about 100 cases)
with three runs per model per case, count per model the misses, the
send-backs for a wrong reason and the false send-backs. Measure what one
rework round costs (agent time, model tokens, the owner's minutes) on a
few real rounds. Multiply, add each model's call cost, and compare. Run
the same kind of count separately for an authoring job.

## What cannot be concluded

- **A ranking.** 22 scored cases and one run per model cannot separate
  most of these models. The tiers are a first reading.
- **How stable any model is.** One run per case; no self-agreement.
- **Much about street-level judging.** Only 5 of the 25 pictures were
  street-level photos; the rest were angled views from above.
- **Anything beyond this job, this prompt and this stage.** Other sub-jobs
  (broken things, fit, before and after) and later stages (materials,
  windows) may rank models differently.
- **Anything about the labels' truth.** One labeller, labelling for "good
  enough for now". The second looks were by one agent from the family of
  one of the judged models.
- **Whether "can't judge" would appear** with the matched-camera sentence
  removed.
- **Settings.** Provider defaults were used. A higher reasoning effort, or
  a fixed output limit for reasoning, could change any model's result.
- **Models not in the run**, such as claude-sonnet-5.5 and gpt-6-astra,
  which were in the earlier dry run.

## Re-test when

- a new model, or a new version of one of these, is released;
- the prompt, the stage text or the case set changes (for example the
  matched-camera sentence, or "can't judge" cases added on purpose);
- the set grows toward the 100 cases [SHOOTOUTS.md](../SHOOTOUTS.md) asks
  for, with repeated runs;
- or by about mid-February 2027 at the latest, whichever comes first.
