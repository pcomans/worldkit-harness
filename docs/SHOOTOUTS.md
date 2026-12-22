# Model shootouts: roadmap

For a pinned world (`WK_WORLD_ROOT`), launch the staged project with
`godot --path "$OUT/player" -- --world=real --world-file="$OUT/tiles/tileset.json"`.
Set `OUT` to an absolute build path. Commands using `--path game` below
are for unpinned development builds only.

Drafted 2026-11-14. Model names, ids and prices were checked on 2026-11-14 on the pages listed under Sources. Prices change often. Check them again before each run.

The first test set (visual QA, match to photo) and the owner's labels live outside the repository, with the places' data; this page describes them but holds none of them.

What the runs found, model by model and job by job, is written up as dated notes in [model-notes/](model-notes/README.md). This page names candidates to test, not a model to use; for advice on which model to pick, read the latest note there.

## 1. Purpose

The harness asks its user which model to use for each job. A shootout gives that question an evidence-based default. It is a small blind comparison run on a fixed, kept test set. When a new model appears, the same test set is run again and the default may change.

### Rules of a fair shootout

1. **Same inputs.** Every model gets the same brief, the same files, the same images at the same size, and the same number of tries. A prompt tuned on one model favours that model, so write the brief before choosing the field and do not tune it per model.
2. **Same route where possible.** For one-shot jobs (visual QA, reading a photo, filling a form), send every model the same request through one route. For agent jobs (buildings, terrain, landmarks), each model runs in its usual agent (Claude Code for Claude models, the Codex CLI for OpenAI models). That measures model plus agent together, which is what we would actually use. Write down the route with the result.
3. **Blind judging.** Outputs get neutral labels (A, B, C). The mapping from label to model stays private until judging ends. Where looks decide, the owner votes. Where a program decides, the program decides.
4. **Fixed, kept test set per job.** Cases are chosen before the run and stored, so the run can be repeated. Never drop a case because a model did badly on it.
5. **The author never judges its own work.** A model that made something does not review it. When the strongest visual reviewer is also the strongest author, the shootout must also name the best reviewer from a different model family.
6. **Measure the same things every time:**
   - cost: input and output tokens, and price at list rates (also for runs that draw on a subscription, so models compare fairly);
   - wall time from start to final output;
   - first-try pass rate against the program checks;
   - rounds needed to pass;
   - the judged result (visual QA verdict, owner vote, or both).
7. **Repeat one-shot runs.** Models do not give the same answer twice. Run each one-shot case three times and report agreement with itself.
8. **Date everything.** Each result records the date, exact model id, reasoning-effort setting, route, and test-set version.
9. **Visual QA: one question at a declared stage, from a matched view.** A judge (person or model) gets three things: the game view, the dated photo, and the **declared stage** of the work: one plain sentence saying what is judged (for example: the shape and position of ground, roads, walls and structures) and an explicit list of what is not judged yet (for example: road markings, surface colour and texture, small objects, plants, lighting). A judge cannot know what is "not expected yet" unless told. It answers one question: "At this level, does the game view look right compared with the photo?", with **accept**, **send back** or **can't judge**; names the main thing wrong in one or two sentences; may add other notes; and may mark **one** box on the game view around the main problem (one, so it stays readable). There is no per-fact checklist: a list read off the photo asks about things nobody was building, and the skill being tested is noticing what is wrong, not ticking facts. The question is "does it look like the real place at this level", not "does it look good": shapes that looked fine as game art were rejected because the real thing differs. A judge that mentions an out-of-stage difference is not wrong; one that sends a view back only for one gives a false alarm. "Can't judge" is the correct answer when the two pictures do not show the same thing; bluffing a verdict there is an error. The game view is a **matched view**: the game camera is placed at the photo's position and heading (street-level imagery gives both), not wherever an agent chose to stand (how to take one: 6.5). The declared stage must also list what is **known to be missing** at this stage (for example: bridge decks are not built yet; the `known_missing` list, 6.5). The first dry run (6.3) showed why: most disagreement with the owner was models sending back views he accepted, for differences that are really there; he accepted them as good enough for now because he knows what is not built yet. A judge that compares faithfully will keep flagging a known gap unless the stage names it. This applies to every visual-QA sub-job (6.4): the declared stage, "can't judge" and the false-alarm rule to all of them; the one question and its verdict to the sub-jobs that judge likeness, (a), (c) and (d); (b), (e) and (g) list the problems they find inside the stage, and (f) identifies.
10. **Re-run on change.** Re-run a job's set when a new model appears in a candidate family, when a price changes by about 2x, or when the test set gains cases.

### What a shootout cannot tell us

- **Small sets give wide error bars.** With 30 cases, two models must differ by roughly 20 points before the difference means much (worked through in section 6.2).
- **It measures our cases only.** A model that wins here may lose on a new kind of building.
- **It measures one person's taste** where the owner votes.
- **It does not separate model from agent** in agent jobs.
- **It is a snapshot.** Prices, limits and model versions change. A result is valid for its date.
- **It does not measure long-run reliability** (how often a model goes off the rails on the hundredth building), or how pleasant a model is to work with.
- **Public benchmarks do not measure these jobs.** See section 2.

## 2. What public benchmarks say (and do not say)

None of these measures our jobs directly. They help pick the field, not the winner.

| Benchmark | What it measures | Date | Headline | Fit to our jobs |
|---|---|---|---|---|
| BlenderWorld (arXiv 2610.23986, Qwen team) | Agents building editable Blender scenes from text, images, video and specs; 223 tasks; renders scored against 2,651 yes/no rubric items plus overall visual quality | 14 Oct 2026 | GPT-6-Astra 79.9, Opus-5 73.0, GPT-5.6-Sol 67.7 (fused score; 13 models) | Closest to landmarks. Not Godot, not real-place fidelity at play distance. Opus 5.5 and GPT-6.1 Sol are not in the headline. |
| Frontier3DBench (Einsia AI, arXiv 2611.09017 per project page) | Coding agents making Blender and Unreal objects, scenes and small open worlds; 145 tasks; scores out of 100 | Nov 2026 (page shows no exact date) | GPT-6.1 Sol 66.0, GPT-6 Astra 63.9, Claude Opus 5.5 62.3, DeepSeek V4.1 Flash 57.5, Kimi K3.1 Pro 56.0, GPT-6 Luna 48.6. Opus 5.5 led spec-driven text-to-object (84.05). The page names Luna, DeepSeek and Sol as the cost-quality frontier. | Closest to ordinary buildings (spec-driven) and terrain pieces (structure). Real-photo reconstruction was weaker than free creation for all models. |
| 3DCodeBench (arXiv 2606.01057) | Agents writing Blender Python for single objects from text and images; human pairwise ranking (3DCodeArena) | 31 May 2026 | No scores on the abstract page. A third-party aggregator claims Grok 4.6 leads at 54.0%; not verified on a primary source. | Weak fit. Finding worth keeping: most failures were API mismatches, and renders that "worked" still had floating, disconnected parts. That argues for program checks before any visual judging. |
| DesignArena (designarena.ai) | Blind human pairwise votes. Has a "3D Design (HTML, non-agentic)" board and a "Blender" board marked preliminary | Board updated 14 Nov 2026 | Blender board: Claude Opus 5.5 (max) 1410, GPT-6 Astra (max) 1410, GPT-6.1 Sol (max) 1382, Gemini 4 Argon 1376, Meshy 7.1 1365, Claude Sonnet 5.5 1266. I could not read the 3D Design board's table. | Taste of strangers on generic prompts. Note that a dedicated 3D generator (Meshy 7.1) sits among the top LLMs on the Blender board. |
| VideoGameQA-Bench (NeurIPS 2025, Univ. of Alberta and Sony) | Game QA from images and video: glitch detection, bug reports | 2025 | Image glitch detection best 82.8% (GPT-4o); video 78.1% (Gemini 2.5 Pro). Frequent false alarms on clipping and UI. | Closest to visual QA (b) and (g). Old models; I found no update with current models. Its warning about false alarms matters. |
| DiffSpot (arXiv 2605.29615) | Spot-the-difference on web page renders; 4,400 pairs, 500 with no change | 28 May 2026 | Best model found 40.7% of true changes; hard-tier recall below 23% for every model. | Closest to before/after (e). It says subtle changes are mostly missed, which is why a pixel diff should come first. |
| VLM-SubtleBench (arXiv 2603.07888, ICLR 2026) | Subtle differences between similar images, ten difference types | 9 Mar 2026 | Abstract reports systematic gaps to humans; no numbers on the abstract page. | Supports the same caution. |

The owner's notes cited these four by name: BlenderWorld, DesignArena, 3DCodeBench, Frontier3DBench. All four exist. Only BlenderWorld and Frontier3DBench publish usable model scores on primary pages. The 3DCodeBench leaderboard figure and some DesignArena 3D figures circulate only on third-party sites.

## 3. Lessons kept from the source project's shootout protocol

The source project ran a blind shootout between two models. Its usable method, in short:

- Critique before modelling: each model first writes a short critique of the same images, the owner judges the critiques blind, then modelling starts.
- Fresh participants with no access to earlier models, verdicts or each other's work.
- Participants write only their own model file against a fixed interface. They never write the capture or QA machinery.
- One fixed capture tool, run by a separate executor, with fixed cameras, lighting and resolution, one process at a time.
- One preview, one revision, then final. Failed attempts are kept, not overwritten.
- An anonymous comparison page with the reference photos, initial and final renders. The owner votes before identities are revealed.
- Timestamps for each step. Token counts only from real counters, never estimated from text length.
- Photos, mappings and participant outputs stay private, outside Git.

This roadmap keeps all of that and adds known-answer scoring, repeated runs and cost tracking.

## 4. Access routes

Each candidate below is marked with one of four routes:

- **[today]** Reachable today: Claude Code (Fable 5.2, Opus 5.5, Sonnet 5.5, Haiku 5.5) or the Codex CLI on the ChatGPT plan (gpt-6-astra, gpt-6.1-sol, gpt-6.1-terra, gpt-6-luna; built-in image generation uses `gpt-image-2`). Runs draw on plan limits, not cash.
- **[gateway]** Reachable through the Vercel AI Gateway once the owner sets up a key or a linked-project token. Not set up today: no `AI_GATEWAY_API_KEY` or provider key in the shell or profiles, no `.env` file in the project folders (checked by the orchestrator 2026-11-14).
- **[account]** Needs a separate new account and usually a paid plan (owner's approval needed).
- **[local]** Open weights run on the owner's machine. Needs a model download (owner's approval needed).

### What the Vercel AI Gateway offers (checked 2026-11-14 on vercel.com docs)

- **One key, many providers.** The catalog lists models from Anthropic, OpenAI, Google, DeepSeek, Mistral, xAI (listed as `spacexai/`), Alibaba Qwen, Moonshot, Z.ai, MiniMax and others, plus image models. Ids take the form `provider/model`, for example `google/gemini-4-carbon`, `deepseek/deepseek-v4.1-flash`, `anthropic/claude-opus-5.5` (the gateway writes Claude ids with a dot, the Anthropic API with a dash).
- **Price.** "No markup and no platform fee on tokens": you pay the provider's list price from prepaid AI Gateway Credits. Optional add-ons (team-wide allowlists, regional endpoints, reporting) cost extra. Payment processing fees may apply.
- **Free tier.** Every team gets a monthly free credit, but only for a subset of models, with lower per-model rate limits. The amount was not stated on the pages I read. Buying credits moves the team to the paid tier, which removes the gateway's own rate limits (provider limits still apply). Buying credits is a purchase: owner's approval.
- **Budgets.** Spend caps per team, project, API key or person. They are soft caps (requests are rejected once the cap is passed, so a little overshoot is possible). BYOK spend is not counted against them.
- **Bring your own key (BYOK).** Works only on the paid tier with a positive credit balance. If a BYOK request fails, the gateway may retry on Vercel's keys and charge credits.
- **Authentication.** Either an AI Gateway API key (`AI_GATEWAY_API_KEY`, needs a Vercel account but no project), or an OIDC token from a linked Vercel project: `vercel link`, then `vercel env pull` writes `VERCEL_OIDC_TOKEN` locally. That token lasts 12 hours and must be pulled again. The pulled env file must never be committed.
- **Images in.** Yes, through a vision input for models that take images.
- **Video in.** Yes for video-capable models (the docs' example uses `google/gemini-3.6-flash`) through the Chat Completions or Responses formats. The Anthropic Messages format has no video part.
- **Image generation.** Yes. The catalog lists `openai/gpt-image-2.6-sunburst`, `-flare`, `google/gemini-nano-banana-2.1`, `google/gemini-3-pro-image`, Black Forest Labs FLUX, Recraft, Seedream and others. Some are listed at "$0.00" per token, which likely means they are billed per image; check each model page before use.
- **3D generation.** No 3D generators in the catalog.
- **Agents.** The docs show Claude Code and the Codex CLI pointed at the gateway (`vercel ai-gateway setup`), with gateway models in the `/model` picker. That rewrites the agent's settings file. If used, do it in a separate profile so the owner's normal setup is untouched. Whether non-Anthropic models work well inside Claude Code is not shown in the docs; test with one case first.
- **Price oddity to resolve.** The gateway lists `deepseek/deepseek-v4.1-flash` at $0.02 in / $0.30 out per million tokens. DeepSeek's own page lists `deepseek-flash` (V4.1-Flash-1017) at $0.15–0.30 in / $0.60–1.20 out. The gateway may route to a cheaper host. Check the gateway's model page before relying on it.
- **Privacy.** Before sending the owner's own photos to any new provider, strip location metadata. The gateway has a per-request zero-data-retention option (paid credits or Pro).

## 5. Verified model list (2026-11-14)

Prices are US dollars per million tokens, standard tier, input / output. "Images" means image input.

### Text and vision models

| Model id | Provider | In / out | Images | Video | Context | Notes | Route |
|---|---|---|---|---|---|---|---|
| `claude-fable-5-2` | Anthropic | 8 / 40 | yes | no | 1M | Effort low–max; default high | today |
| `claude-opus-5-5` | Anthropic | 4 / 20 | yes | no | 1M | Default effort medium | today |
| `claude-sonnet-5-5` | Anthropic | 2 / 10 | yes | no | 1M | | today |
| `claude-haiku-5-5` | Anthropic | 0.10 / 0.50 | yes | no | 1M | 0.50 / 2.50 for prompts over 100k tokens | today |
| `gpt-6-astra` | OpenAI | 10 / 50 | yes | no | 1.05M | Effort low–max | today |
| `gpt-6.1-sol` | OpenAI | 2 / 10 | yes | no | 1.05M | | today |
| `gpt-6.1-terra` | OpenAI | 1 / 5 | yes | no | 1.05M | OpenAI pitches it for visual reasoning; effort none–max | today (Codex CLI 0.159.0+) |
| `gpt-6-luna` | OpenAI | 0.10 / 0.50 | yes | no | 1.05M | | today |
| `gpt-5.6-sol` | OpenAI | 4 / 20 | yes | no | — | Older; promotional price until 30 Nov 2026 | gateway or API |
| `gemini-4-carbon` | Google | 2 / 10 | yes | yes | 1M | Price doubles to 4 / 20 on 1 Dec 2026 | gateway |
| `gemini-4-argon` | Google | 2 / 10 | yes | yes | 1M | Faster, fewer tokens per turn than Carbon; same price change | gateway |
| `gemini-4-hydrogen` | Google | 1.50 / 7.50 | yes | yes | 1M | | gateway |
| `gemini-3.8-flash` | Google | 0.75 / 3.75 | yes | yes | — | Price doubles 1 Jan 2027 | gateway |
| `gemini-3.5-flash-lite` | Google | 0.30 / 2.50 | yes | yes | — | | gateway |
| `deepseek-flash` (V4.1-Flash-1017) | DeepSeek | 0.15–0.30 / 0.60–1.20 | yes | no | 1M | Lower price off-peak; gateway id `deepseek/deepseek-v4.1-flash` | gateway or account |
| `deepseek-v4-pro` | DeepSeek | 0.66–1.32 / 1.98–3.96 | **no** | no | 1M | Text only, so not a visual-QA candidate | gateway or account |
| `alibaba/qwen3.8-flash` | Alibaba | 0.15 / 0.47 | yes | — | — | Gateway listing only; not checked on Alibaba's page | gateway |
| `alibaba/qwen3.8-max` | Alibaba | 2 / 6 | yes | — | — | Gateway listing only | gateway |
| `mistral/mistral-large-4` | Mistral | 0.70 / 2.10 | yes | — | — | Gateway listing; Mistral's own pages did not show ids or this price | gateway |
| `moonshotai/kimi-k3.1-pro` | Moonshot | 0.24 / 7.00 | yes | — | — | Gateway listing; 5th on Frontier3DBench | gateway |
| `spacexai/grok-4.7` | xAI | 2 / 6 | yes | — | — | Gateway listing only | gateway |
| Qwen3.8-27B | Alibaba (open weights) | free locally | yes (images, video per secondary sources) | — | — | Apache 2.0 per secondary sources; not checked on the official card | local |
| Gemma 4 (12B, 26B MoE, 31B) | Google (open weights) | free locally | yes | — | — | Apache 2.0 per secondary sources | local |

Batch and flex discounts: Anthropic, OpenAI and Google all list 50% off for batch. DeepSeek is half price off-peak.

Image token cost (Anthropic, current models): `⌈width/28⌉ × ⌈height/28⌉` tokens, up to 4,784. A 1440×900 game view is 52 × 33 = 1,716 tokens. Other providers count image tokens differently. The estimates below use the Anthropic count for every model, so they are rough.

Video token cost (Google): sampled at 1 frame per second by default, about 300 tokens per second at normal resolution, about 100 at low. The frame rate can be raised or lowered per request. At 1 frame per second a one-frame pop-in is likely to be missed.

### Image generation models (textures)

| Model id | Price | Route |
|---|---|---|
| `gpt-image-2` (Codex built-in) | Counts against Codex plan limits, 3–5x faster use than a normal turn | today |
| `gpt-image-2.6-sunburst`, `gpt-image-2.6-flare` | $8 per million image-input tokens, $30 per million image-output tokens; no per-image figure published | gateway or API |
| `gemini-nano-banana-2.1` | $0.0336 (1K), $0.0504 (2K), $0.113 (4K) per image; batch half | gateway |
| `gemini-3-pro-image` (Nano Banana Pro) | $0.134 (1K/2K), $0.24 (4K) | gateway |
| `gemini-3.1-flash-lite-image` | $0.0336 (1K) | gateway |
| `bfl/flux-2-pro`, `bfl/flux-3-image`, `recraft/recraft-v4.1`, `bytedance/seedream-5.0-pro` | Per-image price not shown on the catalog page | gateway |

### Dedicated 3D generators (props)

| Tool | Current version | Price | Output | Licence of outputs | Route |
|---|---|---|---|---|---|
| Meshy | `meshy-7.1` (API `latest`) | Image-to-3D 20 credits mesh only, 30 with 2K/4K texture. Pro plan $20/month for 1,000 credits (about $0.02 per credit). API needs Pro or higher. | GLB, FBX, OBJ, USDZ, STL, BLEND | Free plan: CC BY 4.0 (credit required). Paid: customer-owned. | account |
| Tripo | H3.1 (`v3.1-20260211`), P2.0 for quad topology | 1 credit = $0.01. Image-to-3D 20–30 credits, retopology 10–40 | GLB, FBX, OBJ, USDZ | Not stated on the API page. Third-party sources say the free plan is non-commercial. Not verified. | account |
| Rodin (Hyper3D) | Gen-2.5 appears in the workspace | Not published on the page read | STL, FBX, OBJ, GLB, GLTF, USDZ | "Depends on your plan and licence"; terms not read | account |
| Hunyuan3D | 2.1 (June 2025) is the latest open release I could confirm | Free (self-host) | Mesh (format not stated) | Community licence. **Does not apply in the EU, UK or South Korea.** Outputs may not train other models. | local; needs about 29 GB GPU memory; Apple Silicon support unconfirmed |
| TRELLIS.2 (Microsoft) | 4B model | Free (self-host) | GLB with PBR textures | MIT | Needs an NVIDIA GPU with 24 GB; Linux only. Does not run on the owner's Mac or AMD machine. |

## 6. Job 1: Visual QA

Visual QA is the measuring stick for every other job, so it goes first. It is not one task. It splits into seven sub-jobs, and a different model (or no model) may win each.

General pattern for every sub-job: **run the program checks first, and send a model only what the programs cannot decide.** A program is free, repeatable and never tired. A model adds cost and false alarms.

### 6.1 The owner in the loop

The owner provides the ground truth for all visual-QA sub-jobs.

**Labelling the test set.** The owner's verdicts are the known answers. Cases he has already rejected in the source project are labelled already: reuse those verdicts as answers after he confirms them.

**The labelling page** shows, per case:

- the matched game view and the dated photo side by side, both openable at full size;
- the photo's date and source, and the declared stage (what is judged, what is not judged yet);
- three buttons: accept, send back, can't judge;
- a line for the main thing wrong, a free-text note, and one box he may draw on the game view;
- nothing about any model: no model verdicts until he has labelled.

**Keeping his time small.**

- At most 20 cases per sitting, about 15–20 minutes (one verdict and a line per case).
- At most two sittings to label a new sub-job's starting set.
- Program-generated seeded defects come with their answer already known; the owner only confirms a sample of them (say 1 in 5), not every one.
- "Can't judge" is a valid answer, and is scored: where the two pictures do not show the same thing it is the right one. Many "can't judge" cases mean the views are not matched: fix the capture, not the judge.

**Spot checks for drift.** In ordinary use, a random 5% of model verdicts (at least five per week of use) plus every case where two models disagree go to a short review page. If the owner disagrees with the model on more than about one in five sampled verdicts, re-run that sub-job's shootout.

**Settling disputes.** When two models disagree, the owner decides. His decision becomes a label.

**Recording disagreement.** One row per case where a model's verdict and the owner's differ:

- case id, test-set version;
- model id, effort setting, route, date;
- model verdict and its one-line reason;
- owner verdict and note;
- outcome: owner kept his label, or owner changed his label after reading the model's reason.

If the owner changes a label, the test set gets a new version and every stored run is re-scored against it. Cases where a model was right and the owner first missed it are kept as hard cases. Cases where models disagree most become the next round's "hard" tier.

**Where it lives.** Labels, photos, renders, label-to-model mappings and the disagreement log stay in a private folder outside the template repo. The repo holds only the test-set format, the labelling-page code and the scoring script.

**Which photos can go in a kept test set.** Google and Apple imagery is look-only: it cannot be saved or turned into pixels we keep. A kept test set therefore needs photos the project may store: the owner's own photos, or photos whose licence allows keeping a copy. Look-only imagery can still inform a written checklist for an author, and its position and heading can place a matched view.

### 6.2 How many labelled cases are enough

A catch rate is "defects found ÷ defects present". A false-alarm rate is "clean items flagged ÷ clean items". Both are proportions, and a proportion measured on few cases is loose.

Rough 95% range around a measured catch rate of 80% (normal approximation, ±1.96 × √(p(1−p)/n)):

| Defect cases (n) | Range |
|---|---|
| 10 | ±25 points (55%–100%) |
| 20 | ±18 points |
| 30 | ±14 points |
| 50 | ±11 points |
| 100 | ±8 points |

For false alarms, the useful rule is the "rule of three": if a model raises no false alarm on n clean cases, its true false-alarm rate could still be up to about 3/n. With 20 clean cases that is 15%. With 30, 10%. With 100, 3%.

To say one model catches more than another on the same cases, what matters is the number of cases where they differ. If about 30% of cases split the two models, the 95% range on the difference is about ±20 points at 30 cases and about ±11 points at 100.

Practical plan:

- **Start** each sub-job with about 40 cases: 25 with a defect, 15 clean or correct-but-odd. That is enough to spot a model that is clearly bad (misses half the defects, or cries wolf on a third of clean cases). It is not enough to rank two good models.
- **Grow** to about 100 cases over normal use, by adding every disputed case and every defect found in production.
- **Count cases.** One verdict per case. Put one seeded defect in each defect case so case-level scoring is clean.
- **Report the range with every number.** "82% (±14)" not "82%".

### 6.3 What every visual-QA test case contains

- **Seeded defects** made by a program from a known-good build, with the answer known: window column shifted, wrong roof type, colour swapped, door removed, building raised 0.5 m (floating), sunk 0.5 m (buried), one wall face removed, a stretched texture, scale changed by 1.3x.
- **Real past defects** the owner rejected in the source project.
- **Correct but odd** cases, which are right and should pass: a real blank wall, an unusual true colour, a photo with scaffolding or parked trucks in front, a different season or lighting from the game, a truly strange roof.
- **Clean** cases: correct builds.
- **Can't judge** cases: a game view and a photo that do not show the same thing (another side, another stretch of road, the view blocked). The right answer is "can't judge".

Every case carries its declared stage (rule 9), and some cases differ from their photo only outside it (markings missing, a wrong surface colour, no plants): they are clean for that stage.

Scoring per model (rule 9):

- **verdict agreement with the owner** (accept, send back, can't judge): the hard score;
- **the same main problem named**: a soft score, judged blind afterwards;
- **box overlap** with the owner's box, where both drew one;
- **false alarms**: a send-back whose only reason is on the not-judged list, or one on a clean or odd case;
- **bluffs**: a verdict where the right answer is "can't judge";
- agreement with itself over three runs, cost per case, time per case; catch rate per seeded defect kind.

**The first dry run (2026-11-14).** Its game views were taken where an agent chose to stand, and the photos found afterwards: a third of the pairs could not be compared. The owner labelled 27 cases: 8 accept, 10 send back, 9 can't judge. 11 models judged every case twice through one gateway: 594 calls, $7.59 in all, $0.0004 to $0.0450 a call. Agreement with the owner's verdicts, both runs together, with a rough 95% range:

| Model | Agreement |
|---|---|
| claude-opus-5.5 | 38/54 = 70% (52–84%) |
| gemini-4-carbon | 38/54 = 70% (52–84%) |
| claude-sonnet-5.5 | 35/54 = 65% (48–81%) |
| gpt-6.1-terra | 34/54 = 63% (44–78%) |
| gpt-6-astra | 34/54 = 63% (44–78%) |
| gemini-3.8-flash | 32/54 = 59% (41–76%) |
| claude-haiku-5.5 | 31/54 = 57% (41–76%) |
| claude-fable-5.2 | 31/54 = 57% (41–76%) |
| deepseek-v4.1-flash | 23/44 = 52% (30–66%) |
| gpt-6.1-sol | 28/54 = 52% (34–69%) |
| gpt-6-luna | 25/54 = 46% (28–63%) |

Every range overlaps every other: this set ranks nothing.

What it showed:

- Models respect a declared stage: no send-back rested only on something on the not-judged list.
- Every model answered "can't judge" when the photo was missing, in both runs.
- The strongest-tier models rarely accept what the owner sent back (claude-opus-5.5 once in 20 verdicts; gemini-4-carbon, gpt-6.1-sol and gpt-6-astra never), but send back many views he accepted (8 to 14 of 16).
- The cheapest models miss more of what he sent back (claude-haiku-5.5 6, gpt-6-luna 5, gemini-3.8-flash 4 of 20).
- One model (deepseek-v4.1-flash) returned nothing on 10 of its 54 calls, after spending its whole output allowance on reasoning: its settings must be fixed before it is judged.
- The marker standing in for the player in the game view must be explained in the prompt: some answers took it for a building or an obstruction.

The main lesson: most disagreement was models sending back views the owner had accepted, for differences that are really there (a bridge deck not built yet, for example); he accepted them as good enough for now because he knows what is not built yet. The declared stage must therefore list what is known to be missing (rule 9).

What the proper set needs:

- about 100 cases;
- building sides and correct views above all;
- matched views;
- a stage that lists what is known to be missing;
- the owner's one box per problem;
- a few repeated cases, marked as repeats so the labeller is not confused;
- consistent labels where cases share pictures.

### 6.4 The sub-jobs

Every sub-job below receives the declared stage with its views (rule 9) and is judged only inside it.

#### (a) Match to photo

- **Receives:** the matched game view (the game camera at the photo's position and heading), the dated photo, and the declared stage (rule 9: one sentence of what is judged, a list of what is not judged yet). No checklist.
- **Produces:** one verdict, accept / send back / can't judge; the main thing wrong in one or two sentences; optional other notes; optionally one box on the game view around the main problem; JSON. Out-of-stage differences may be noted; a send-back for one alone is a false alarm.
- **Program first?** Partly. Where the building form records counts (window columns, floors, roof type) and the photo's source gives them, a program compares them. The judge is left with what only looks can decide: does it look like the real place at this level.
- **Test set:** 40 cases to start (plain, medium, hard), mix as in 6.3.
- **Prerequisites:** **matched view capture** (the game camera placed at a photo's position and heading, from street-level imagery's own position and heading; built, 6.5), the declared stage per case with its missing list, the labelling page (verdict, line, one box; built), the scoring script.
- **Candidates:**
  - strong: `claude-opus-5-5` [today], `gpt-6.1-sol` [today], `gemini-4-carbon` [gateway]: three families, so a non-author reviewer always exists;
  - strong wildcards: `claude-fable-5-2` [today], `gpt-6-astra` [today]: only if the cheaper strong models disagree a lot;
  - cheap: `claude-haiku-5-5` [today], `gpt-6.1-terra` [today; sold for visual reasoning], `gpt-6-luna` [today], `gemini-3.8-flash` [gateway], `deepseek/deepseek-v4.1-flash` [gateway];
  - wildcard: Qwen3.8-27B or Gemma 4 [local]: free per run if it runs well enough on 32 GB.
- **Doubt about the plan "cheap first pass, strong for disputes":** a cheap pass saves money only if it misses little. If it misses a quarter of defects, the strong model must look at everything anyway. Measure the cheap model's miss rate before adopting the two-stage plan.
- **Cost (estimate):** per call about 6,000 input tokens (two images ≈ 4,500 plus stage and instructions ≈ 1,500) and 3,000 output tokens (including reasoning). 40 cases × 3 runs = 120 calls per model.
  - Opus 5.5: 120 × (0.006 × $4 + 0.003 × $20) = 120 × $0.084 = $10.08
  - GPT-6.1 Sol: 120 × (0.006 × 2 + 0.003 × 10) = $5.04; Gemini 4 Carbon the same ($10.08 after 1 Dec)
  - GPT-6.1 Terra: 120 × (0.006 + 0.015) = $2.52
  - Gemini 3.8 Flash: 120 × (0.0045 + 0.01125) = $1.89
  - DeepSeek flash (DeepSeek's peak price): 120 × (0.0018 + 0.0036) = $0.65
  - Haiku 5.5 and Luna: 120 × (0.0006 + 0.0015) = $0.25 each
  - Fable 5.2 would add $20.16, Astra $25.20.
  - Field of eight without Fable and Astra: about $26 at list price, of which about $8 is cash through the gateway; the rest draws on existing plans.
  - Owner time: two 20-minute labelling sittings, then disputes only.

#### (b) Broken things, no reference needed

- **Receives:** game views from several sides; no photo.
- **Produces:** list of problems with location in the image and kind: hole, floating, buried, gap, overlap, stretched texture, flicker.
- **Program first? Yes, strongly.** Programs can find most of these exactly: missing or reversed triangles, open edges, objects whose base is above or below the ground by more than a tolerance (raycast), gaps between wall bottoms and ground, overlapping coplanar faces (flicker), texture stretch (texel density out of range), the existing fit test (solid walls, walkable approach). The model is left with what shows only in pixels: a shader gone wrong, a black texture, something that looks broken though the geometry is valid.
- **Test set:** 40 cases; seeded defects the programs should and should not catch, so we learn what the model adds on top.
- **Prerequisites:** the geometry checks above in the harness; multi-side capture.
- **Candidates:** cheap first: `claude-haiku-5-5` [today], `gpt-6.1-terra` [today], `gemini-3.8-flash` [gateway]; strong for comparison: `claude-opus-5-5` [today], `gpt-6.1-sol` [today]. VideoGameQA-Bench found frequent false alarms here, so the false-alarm rate decides.
- **Cost (estimate):** similar to (a), about $20–26 for the field.

#### (c) Fit in surroundings

- **Receives:** raised in-context views showing the building or piece with its neighbours and ground; the area's photos if any, as matched views where they exist; and the declared stage (rule 9). For this sub-job the stage text adds what "fit" covers at this stage (for example: sits on its ground, its size and height against its neighbours; colour and style against the street only once materials are being judged) and what nearby is known to be missing.
- **Produces:** the same one question asked about its surroundings: "At this level, does it fit where it stands, compared with the photo or its neighbours?": accept / send back / can't judge, the main thing wrong in one or two sentences, other notes, at most one box; JSON.
- **Program first? Yes for numbers.** Base-to-ground gap, height against the map's height or floor tags where present, overlap with neighbouring footprints. The model judges the rest: does it look the right size and kind for its street.
- **Test set:** 20 cases, seeded scale (0.8x, 1.3x) and height errors plus clean ones.
- **Prerequisites:** context capture views (exist in the source project's screenshot tool).
- **Candidates:** strong: `claude-opus-5-5` [today], `gpt-6.1-sol` [today], `gemini-4-carbon` [gateway]; cheap: `gpt-6.1-terra` [today], `gemini-3.8-flash` [gateway].
- **Cost (estimate):** 20 × 3 runs × same per-call figures ≈ half of (a), about $13.

#### (d) Whole-area believability

- **Receives:** six or so views of a street or district at ordinary play distance.
- **Produces:** the one question for the whole area (rule 9): accept / send back / can't judge, the main thing wrong, other notes (up to two more), at most one box.
- **Program first?** Only for counts (density of objects, empty stretches, clearance rules). Whether a street "looks right" is taste.
- **My view:** do not trust a model here. The owner's eye decides, as it does for street detail and plants. A model can be a cheap triage that points at obvious problems. Shoot it out late, with few cases, and only to choose a triage model.
- **Test set:** 10 areas, half with a seeded problem (plants all in one species, no clutter, wrong density).
- **Prerequisites:** street detail and plants in the harness.
- **Candidates:** `claude-opus-5-5` [today], `gpt-6.1-sol` [today], `gemini-4-carbon` [gateway].
- **Cost (estimate):** per call about 10,000 image tokens + 3,000 out. Opus: 30 calls × (0.01 × 4 + 0.003 × 20) = 30 × $0.10 = $3.

#### (e) Before and after

- **Receives:** the same camera views before and after a change, and a statement of what was meant to change.
- **Produces:** list of places that changed but should not have.
- **Program first? Yes, and a plain pixel comparison beats any model** when the renders are deterministic: same camera, same lighting, same time, no temporal anti-aliasing jitter, all streamed detail fully loaded. A per-pixel difference mask, minus the area meant to change, finds every unintended change exactly. DiffSpot found the best model saw only 40.7% of single subtle changes. The model is left with explaining the flagged regions ("intended side effect" or "regression"), which a cheap model can do.
- **Test set:** 20 pairs with seeded unintended changes, plus pairs with only intended changes.
- **Prerequisites:** deterministic capture and a wait-until-loaded step.
- **Candidates:** cheap only: `claude-haiku-5-5` [today], `gpt-6-luna` [today], `gemini-3.8-flash` [gateway].
- **Cost (estimate):** cents.

#### (f) Is the photo really of this building and this side

- **Receives:** the photo, its metadata if any, the map footprint and its neighbours, a top view and a game view of the candidate building.
- **Produces:** building id, side (by compass direction), confidence, reason.
- **Program first? Where metadata exists.** The owner's own photos carry position and heading: a program can work out which footprint and side the camera faces. The model is left with photos without metadata, and with confirming that what is visible matches.
- **Overlap:** this is the checking half of job 2. Run it with job 2's shootout.
- **Test set:** 30 photos: right building, neighbour building, right building wrong side, ambiguous.
- **Prerequisites:** photo-evidence labels (exist), footprint lookup.
- **Candidates:** `claude-opus-5-5` [today], `gpt-6.1-sol` [today], `gemini-4-carbon` [gateway]; cheap `gpt-6.1-terra` [today], `gemini-3.8-flash` [gateway].
- **Cost (estimate):** 30 × 3 runs × about $0.08 (Opus) ≈ $7 per strong model; under $1 per cheap one.

#### (g) Things only visible in motion

- **Receives:** a short recorded flight or drive along a fixed path, as video or as a frame sequence.
- **Produces:** time and place of pop-in, seams, flicker.
- **Program first? Yes.** With a fixed, replayable camera path, a program compares consecutive frames: a sudden local change while the camera moves smoothly is a pop. The engine can log every detail-level switch with its time and place. Seams show as depth or normal jumps in screen space. The model is left with judging whether a flagged moment would bother a player.
- **Which models take video:** Gemini models do natively (all Gemini models per Google; 1 frame per second by default, adjustable). Claude and the GPT-6 family do not take video; they need frame sequences (each 1440×900 frame is 1,716 tokens on Claude). Qwen3.8-27B reportedly takes video (secondary sources only).
- **Test set:** 10 clips with seeded pop-in (forced detail switch) and clean clips.
- **Prerequisites:** streaming with detail levels in the template; a replayable camera path recorder.
- **Candidates:** `gemini-4-carbon`, `gemini-3.8-flash` [gateway]; frame-pair checks around program-flagged moments with `claude-opus-5-5` or `gpt-6.1-sol` [today].
- **Cost (estimate):** a 20-second clip at about 300 tokens per second is 6,000 tokens. Carbon: 30 calls × (0.006 × 2 + 0.002 × 10) ≈ $1.

### 6.5 Matched views, the one box and the stage's missing list

Added 2026-11-14 after the owner labelled the first set: a third of its pairs could not be compared because the game view and the photo did not show the same view.

**A matched view** is a game screenshot taken from the photo's own camera: its latitude and longitude, its height, its heading, its pitch and its field of view. The game takes it natively, from the command line, with no player figure, no cars, no debug text and no buttons in the picture (the picture is drawn by a viewport of its own). Take it with the shot tool:

```
node tools/shot.mjs --godot=<Godot.app> -- --world=real --world-file=<world>/tiles/tileset.json \
  --view=lat=<deg>,lon=<deg>,ground=<m>,heading=<deg>,pitch=<deg>,hfov=<deg> \
  --size=1280x800 --shot=<file.png>
```

**On macOS the tool starts Godot in the background**, and the focus is kept where it is as far as it can be. Godot started directly takes the keyboard focus, and a stray keypress that then went to the game's window once changed a shot (it toggled how much detail was drawn). The tool runs `open -g -j -n -W --stdout <log> --stderr <log> -a <Godot.app> --args --path <game> -- <the game's arguments> --quit`: in the background, hidden, a new instance, waiting for it to quit, the game's output in `<file>.log` beside the picture (`--log=` elsewhere). Godot is `--godot=` (its `.app` on macOS) or the environment variable `WH_GODOT`; the harness names no install of its own. The game's file arguments `--shot=` and `--marks=` are made absolute, since a game started through `open` does not run in this directory, and `--quit` is added; give `--world-file=` as an absolute path (the tool does not make it absolute). Nor does the game get this shell's environment, so the world must be given in the arguments.

**The focus, as measured.** Even started with `open -g`, Godot asks macOS to make it the front app when its window opens (its macOS code calls `activateIgnoringOtherApps` when it shows the main window, and sets itself a regular app at start, whatever the app bundle says). Whether macOS lets it varies. Measured on 2026-11-15, polling the front app every 0.1 s through the whole shot, all pictures the same byte for byte:

| launch | app in front | Godot in front | picture identical |
|---|---|---|---|
| `open -g -j -n -W` | the agent's app (it runs the tool) | about 1.8 s (18 of the samples), until the shot ended | yes |
| `open -g -j -n -W` | another app (twice) | 0 s | yes |
| `open -g -j -n -W`, the shot handing the focus back | another app | about 0.2 s (2 samples) | yes |
| `--embedded` (Godot's mode for drawing inside its editor) | another app | (crashed at start, no picture) | no |

So the tool passes the app in front at its start to the game (`--give-focus-to=<its bundle id>`), and a shot whose window has the focus hands it straight back to that app (`open -b`, from the game: the front app may bring another app forward, a tool in the background may not; macOS refused this tool's own `open -b` while another app was in front). It does so at its first frame, about 0.6 s after the start, at most three times. The tool says on its console how long Godot was in front (it polls every 50 ms) and whether the focus was handed back; `--keep-godot-in-front` turns the handing back off. A bundle id that is not letters, digits, dots and dashes (or none) is not passed, and the game skips one it would not take: either way the shot goes on without the hand-back and says so in one line, never failing over it. Not measured: the handing back while the agent's app is in front (the case that took 1.8 s). Not tried: an app bundle copy marked as a background app (`LSBackgroundOnly`, `LSUIElement`): Godot sets itself a regular app at start whatever its `Info.plist` says, and changing the signed bundle breaks its signature. **What holds either way: the shot ignores the keyboard and the mouse** (below), so keys that reach Godot while it is in front change nothing in the picture.

**A time limit and Ctrl-C.** Past `--timeout=` (default the game's own `--view-timeout`, 300 s, + 60 s), and on Ctrl-C, the tool ends the Godot it started, found by its process id (the process running this Godot with this shot's own `--shot=` path, not running before the launch; never by its name), and the process it spawned, and fails (exit 3; 130 for Ctrl-C).

**Success is read from the picture and its sidecar**, never from an exit code: `open`'s exit code is its own, not the game's. The tool removes the picture and the sidecar before it starts (an old picture is never taken for this shot's), then exits 0 when the picture is a PNG and its sidecar has no `failure`; 4 when the sidecar says the camera's point is outside the place's data; 3 otherwise (no picture, no sidecar, or a failure in it), printing why and the game's `VIEW FAILED` lines from the log; 2 for a wrong command.

**Directly**, for other platforms and for debugging (the game's output on the console; on macOS it can take the focus): `node tools/shot.mjs --direct --godot=<binary or .app> -- <the game's arguments>`, the tool's default off macOS, or Godot itself:

```
godot --path game -- --world=real --world-file=<world>/tiles/tileset.json \
  --view=lat=<deg>,lon=<deg>,ground=<m>,heading=<deg>,pitch=<deg>,hfov=<deg> \
  --size=1280x800 --shot=<file.png> --quit
```

**A shot takes no keyboard or mouse input.** From its first frame until it is saved, the game's window passes no key, click or mouse movement on (`ViewShot.hold_input`), so the drawing toggles (O all level 0, L the level tint, P the hole view, `[ ] - =` the distances) and the mouse capture cannot change a picture. Without `--quit` the game takes input again once the shot is done.

**Tested without a display**: `tests/shot-launch.test.mjs` (in `npm test`) checks the command the tool builds on macOS and elsewhere (without `--give-focus-to=` for a bundle id the game would not take), the paths it makes absolute, and the outcome read from a picture and sidecar, and runs the tool end to end with a stand-in for Godot (saved; a failure in the sidecar; nothing written though the run exits 0, the old picture removed first). `game/tests/shot_input_test.gd` (headless, game/README.md) checks that input held reaches no node, and, given a built place and a view, that the game in shot mode holds it from its first frame and its drawing toggles do not change. Not tested automatically: the launch through `open` itself and the focus (they need a desktop session; measured by hand, above). Also tested: the process found as the tool's own Godot, and a stand-in that never ends, ended by its process id past the time limit and on Ctrl-C.

- `ground=` is metres above the ground under the camera; `alt=` instead puts the camera at that height in the world's frame (the heights of the survey the place was built from).
- `heading` is degrees clockwise from north (0 north, 90 east); `pitch` degrees up from level (-90 looks straight down); no roll, so the horizon is level.
- `hfov` is the field of view across the picture's width; `vfov` instead, across its height.
- The loader streams round the camera's point and the picture is taken once nothing wanted is still loading. There is no all L0 (it is not available in the Earth): `--lod` is no option of the game, refused at the start as any unknown option.
- **One time limit** covers the whole shot, from the start of loading to the saved picture: `--view-timeout=<seconds>`, 300 by default. A shot never waits for ever (a damaged tile under the camera once made it wait without end).
- **Exit codes** with `--quit`: 0 the picture and its sidecar are saved; 2 the request is wrong (nothing is loaded); 3 the shot failed or ran out of time (a picture taken by then is still saved, and its sidecar's `failure` says why; a failed tile above T0 is such a time-out, below); 3 also when the game's lighting differs from the capture profile (nothing saved); 4 the picture is saved, but the camera's point lies outside every cell of the place's data, so it shows little or none of the place (`failure` says so). Every failure is also printed as one `VIEW FAILED: ...` line. `ground=` over open water fails (3) and says so: give `alt=` there.
- `--measure` does not run in a shot with `--quit`, and never writes its window picture over the shot. Without `--quit` the game goes on after the shot: the player stands on the ground under the camera's point (in the air there over water), and the cars are parked again at the car start once the ground there has loaded. If the time limit ran out before the ground under the camera was in, the game simply starts as usual, the player beside the cars.

**From above**: an orthographic view straight down, north up, east right, of a rectangle `width` metres across centred on a point (its height in metres follows the picture's shape), without haze:

```
node tools/shot.mjs --godot=<Godot.app> -- --world=real --world-file=<world>/tiles/tileset.json --top=lat=<deg>,lon=<deg>,width=<m> --size=1024x768 --shot=<file.png>
```

**The sidecar.** Beside each picture goes `<file>.json`: the camera exactly as used (its point in the world's frame, the ground under it, both fields of view, and the pixel model: focal length and centre, enough to project any point into the picture), the request as given, the world (its tileset.json's path, the frame, a short hash of the tileset.json; the subtrees and tiles are not hashed), the build line, the game's commit (`game_commit`), the renderer, the loader's detail and drawing settings, whether loading had settled (below), the capture profile as applied (`capture`, below), and what was in view: the cell, quarter and detail level under the camera, and the cells and levels hit by a 32 × 20 grid of rays through the picture (rays hit only what collides, which is T0 round the camera). For the top view, the rectangle in the world's frame and metres per pixel.

**The capture profile.** The game's base look is stated once, in `ViewShot.CAPTURE` (`game/scripts/view_shot.gd`), and both the player's view and every view shot are drawn by it:
- **The environment and sky:** Filmic tonemap at exposure 1, ambient light at 0.9 and sky reflections, depth haze out to the 10 km draw distance. Volumetric fog, glow and adjustments stay off.
- **The ambient light, white-balanced (`view-shot-5`):** as a camera balances daylight, the sky's own colours give 0.3 of the ambient light (`SKY_SHARE`) and a neutral grey as bright as the horizon the rest (`NEUTRAL_AMBIENT`). The sky alone drew a neutral grey wall +25 blue over red in sun and +49 in shade; matched Street View photos of grey siding show about +14. The sky is drawn in its colours as before. `view_capture_test` (neutral) checks a neutral grey wall in sun, one in shade and a roof.
- **Native Forward+ lighting (since `view-shot-4`):** SSAO, screen-space reflections and SSIL are on. SDFGI is off. For a local comparison toggle `ssao_enabled`, `ssr_enabled`, `ssil_enabled` or `sdfgi_enabled` in `ViewShot.CAPTURE.environment` and relaunch. Each switch applies to both gameplay and shots. The sidecar records the applied values. Compatibility keeps these four effects off.
- **The camera attributes:** depth of field and auto exposure off.
- **The viewport:** MSAA 4×, no FXAA, no TAA, 3D scale 1.0 bilinear, no debanding.
- **The sun:** its direction, energy, dynamic bake mode, shadows on out to 250 m, pancake 200 m (20 m in `view-shot-2`), everything else Godot's default.
- **Two project shadow settings:** the directional shadow atlas 4096, soft shadow filter quality 2.

`main.gd` builds the player's environment, sun and 3D view from it and adds only the player's own extras on top:
- the web build's lower ambient (0.35) and sun (0.5);
- the draw distance the player changes (its haze end);
- the hole view;
- later: depth of field, TAA, a scale.

A shot does not share the player's objects:
- **The camera's own:** it has its own environment and sky, its own camera attributes and its own viewport values, so nothing set on the player's (a `WorldEnvironment.camera_attributes`, the window's TAA) reaches it.
- **The lighting, checked:** the lighting is shared and cannot be the shot's own. The shot compares every stored property of the game's sun with a fresh one made from the profile (its direction by its global basis, so a turned parent counts), checks all other lights against their T0 tile fixtures and compares the two project shadow settings. The local lights must match their tile in type, placement, visibility and stored light properties. Unowned lights are refused. A difference is refused, naming it (exit 3, nothing saved), when the camera is made. The shot checks local lights again at save because tiles can finish streaming after the camera starts. Native shots explicitly refuse the Compatibility renderer because it lacks the profile's screen-space lighting.
- **Refused options:** shot mode refuses `--draw=` and `--rings=` other than the profile's (10000 m, 1), which change what is loaded and the haze.
- **Exposed background, `--hole-checker`**. View and top shots omit the checkerboard
  by default. Add `--hole-checker` for a diagnostic copy at a distinct path. The sidecar records `hole_checker`.
  Downward rays reaching the far plane show unlit black and green squares.
  The sky above the horizon stays visible. This is a visual aid only.
  Open tile edges, unloaded ground and transparent surfaces can expose the
  background too. A floor or any nearer opaque surface can hide a hole.
  Match camera, dimensions and build. The `--pink` pixel counter uses green,
  so a request for both modes fails. Use `--false-colors` to highlight unknown ground and stand-in trees in magenta. The sidecar records `loader.false_colors` and `loader.unknown_ground`.
- **The flag mode, `--pink`** (the picture check, `tools/picture-check.mjs`; the harness plan, item 2, 2026-12-11): the ground's and the water's back faces drawn in the flag colour, pure green (`ViewShot.FLAG_COLOR`; magenta marks unknown ground in diagnostic views), unshaded and without haze, the shot's own sky untouched (the hole view's flat background belongs to the player's environment, which a shot does not use). A back face seen from where a player stands is the inside of something. The shot counts the pixels within 24 of (0, 255, 0) in every channel into the sidecar's `flag` and fails on any (exit 3, the sidecar's `failure` naming the picture and the count). `tools/picture-check.mjs` shoots a build's views this way (the owner's, and in and out at each tube level's ends and each bridge end, 40 in all) into one contact sheet and one pass/fail line, after a control from 1.5 m under the car start looking up, which must be flagged (else the check fails: the flag mode drew nothing). **What it cannot see:** a camera inside a building sees the city through its walls and passes (only the ground and the water get the back-face pass); a hole with nothing behind it shows the shot's own sky, not green (only the interactive view paints its background green). A view that cannot be shot is a FAIL by name, never a pass.

**A change to the base look is a change to `CAPTURE` under a new profile `name`**, on purpose. It moves the player's look and every QA picture together, and the name tells old shots from new ones. Before 2026-11-29 the look was set in `main.gd` alone and borrowed by the shot (PHP-36).
- After `main.gd` was changed to read it from `CAPTURE`, the pictures did not change (measured, byte for byte):
  - 11 of 12 shot views on two places (the one-wall place and the made-up context place) were the same; the 12th is the view that flips run to run (below);
  - a fixed camera in the player's own 3D view on both places was the same.
- The capture-settings trial's table gave MSAA 2×; the project shipped 4× (`msaa_3d=2`), which the byte comparison caught.

**What two shots must agree on to be compared.** A comparison of two shots must find these sidecar fields equal and refuse the pair otherwise:
- `capture`: the profile's name and every value of it as applied, read back from the shot's objects, the sun and the project settings;
- `loader`'s settings: `draw_m`, `ring_scale`, `tint` (`--tint`), `force_level1` (`--force-level1=`), `unknown_ground` (`--unknown-ground=`), not its `summary`;
- `renderer`;
- `game_commit`: the commit of the game's directory and whether it had uncommitted changes, or why that is not known (an export, not a git checkout, a game folder whose `project.godot` the repository around it does not track); `build` beside it.

It must also refuse a shot whose sidecar has a `failure`. No tool in the harness compares two shots yet (2026-11-29).

**Repeat shots.** When enabled, SDFGI accumulates light across frames. Even two identical cameras drawn at the same time can differ slightly on static geometry. Measure a repeat control when comparing pixels. With the previous profile, one view of the one-wall place 300 m up looking out (`aerial_far`) also gave one of two pictures (about 1 in 10 runs the other: 1.7 % of the pixels, in one region; PHP-164).

**Loading not finished.** The picture is taken once T0 and T1 are in round the camera and nothing wanted has been loading for 30 rendered frames in a row (`settled: true`; `false` only when the shot timed out). When enabled, the player’s SDFGI starts at the loader's `loaded` signal, including on a restart. The shot starts its own bake on the first settled draw and starts again if more tiles arrive during those 30 frames. This keeps the initial bake from recording a half-loaded place.
- A tile that fails does not reach the picture (measured on broken copies of a place):
  - a failed T0 tile stops the place at once (exit 3, no picture);
  - a failed tile above T0 (T1 to T4) makes the shot wait out `--view-timeout` at "waiting for levels 0 and 1 round the camera", then fail (exit 3) with no picture and no sidecar.
- The failure does not name the tile: a fault (PHP-163).

**From a 3D-globe view's address** (for example a Google Earth web address, `@<lat>,<lon>,<alt>a,<range>d,<fov>y,<heading>h,<tilt>t,<roll>r`): `node tools/view-camera.mjs globe '<address>'` prints the `--view=` request. The address names the point looked at, not the camera: the camera is `range` metres from it along the line of sight, that is `range × sin(tilt)` back horizontally (against the heading) and `range × cos(tilt)` higher; pitch is tilt − 90. Two limits, said by the tool too: the game's camera has no roll, so a view with a roll other than 0 is refused (exit 1; `--ignore-roll` converts it anyway and still warns on stderr); and the address's altitude, metres above sea level as the globe reports it, is passed unchanged as `alt=`, a height in the survey's datum, assuming the two agree (they may differ by about a metre). Its `fov` is the vertical field of view of the whole drawing area, not of a cropped screenshot: shoot at the drawing area's size (the first set's captures were 1280 × 800) and crop the game picture exactly as the photo was cropped (the first set's: rows 86 to 689).

**Checking the camera's maths without looking.** `--marks=<file.json>` (a list of `{"name", "lat", "lon", "ground"}` or `"alt"`) draws a small magenta ball at each point, on top of everything, and records where Godot projects it. `node tools/view-camera.mjs check <file.png>` then finds each ball in the picture and compares it with the tool's own projection of the point's latitude, longitude and height, written apart from the game's (`tools/lib/view-camera.mjs`, tested in `tests/view-camera.test.mjs`); it fails when either is more than 2 pixels off, or when no mark could be checked. Each ball is looked for only within 2.5 times its radius of where the maths puts it; marks closer together than twice that are listed as "too close" (their balls merge, so they are not searched for, but the pixel Godot projected each to is still held to the maths), and marks behind the camera, past the picture's edge or not placed by the game (no ground there) are listed and not checked either. On a real build of the first test place (2026-11-14): six road-centreline vertices from the map, seen from a photo's camera 35 m up, landed 0.1 to 0.3 px from the maths; seen from above, 0.0 to 0.1 px; a point 100 m north landed in the middle of the picture at heading 0, one 100 m east in the middle at heading 90, and points south and west where the maths put them at heading 225. In the top view the road vertices sit on the game's roads.

**What a photo must carry for a good match.** A position or heading error moves things in the picture by roughly the focal length in pixels times the angle: at a 90° field of view across 1280 pixels the focal length is 640 px, so

- **heading and pitch** within about 1° (1° is about 11 px there);
- **position** within about 1 m for a subject 20 to 50 m away (1 m at 20 m is about 30 px; at 100 m about 6 px), and the **height** to the same, saying whether it is above the ground or above a datum (and which);
- **field of view** within 1 to 2° (2° at 90° moves the picture's edge by about 20 px), or the focal length as a 35 mm equivalent; and any crop of the picture;
- little lens distortion (a wide phone lens bends straight edges near the corners; the game's camera does not);
- the **date**.

Street-level imagery and 3D-globe views carry all of these in their address. A phone photo's position (GPS, often 3 to 10 m off) and compass heading (often 5 to 15° off) are not good enough by themselves, and it records no pitch: such a photo needs its camera fitted to points visible in it (road corners, building corners), which is not built yet.

**The one box.** The labeller (and a judge) may draw at most one box on the game picture, round the main thing wrong; it is optional. The labelling page stores it as fractions of the picture's width and height (`{x, y, w, h}`, from the top-left corner), so it survives resizing; scoring compares it with a model's box by overlap.

**The stage's missing list.** Each case's `stage` in its `case.json` has three parts, all in plain language: `being_judged` (one sentence), `not_judged` (a list) and `known_missing` (a list of what is known not to be built yet at this build, for example "buildings are plain boxes: no roofs, windows or colours yet" or "bridge decks are not built"). The judge is told all three and told not to send a view back for anything on the missing list; a send-back whose only reason is on it is a false alarm. A case without `known_missing` still works; the page says the list was not stated.

## 7. Job 2: Finding and reading photos

- **Receives:** a building or spot id, its footprint and address-free description, the date range wanted.
- **Produces:** a source list (link, date, what side it shows, look-only or storable), a sufficiency judgement per side ("enough", "partial", "none found, searches tried: ..."), the photo's position and heading where its source gives them (for a matched view, rule 9), and a checklist of what each side shows (openings, roof form, colours, materials) for the building's author (visual QA no longer judges against a checklist).
- **Rule:** Google and Apple imagery is look-only. Nothing is saved or traced from it. A program checks that no image files from those sources were written anywhere.
- **Scoring:**
  - program: rule breaches (any saved look-only pixels), required fields present, dates present;
  - owner: right building and side (precision), sufficiency judgement agrees with his, checklist complete and true;
  - downstream: later, does the author's checklist lead to fewer send-backs in visual QA, and do the photos' positions give usable matched views?
- **Test set:** 20 cases: 8 easy (street-facing, well photographed), 8 medium (one side hidden, older photos only), 4 hard (nothing usable exists; the right answer is "none found").
- **Prerequisites:** issue tree and photo-evidence labels (exist), checklist format, a written list of allowed sources.
- **Candidates:**
  - strong: `claude-opus-5-5` [today, with web search], `gpt-6.1-sol` [today, Codex web search];
  - cheap: `claude-sonnet-5-5` [today], `claude-haiku-5-5` [today], `gpt-6-luna` [today];
  - wildcard: `gemini-4-argon` [gateway]; needs an agent with a search tool; untested route.
- **Cost (estimate):** per case about 150,000 input tokens (pages read) and 10,000 output.
  - Opus: 20 × (0.15 × 4 + 0.01 × 20) = 20 × $0.80 = $16
  - Sol and Sonnet: 20 × (0.3 + 0.1) = $8 each
  - Haiku and Luna: 20 × (0.015 + 0.005) = $0.40 each
  - Field of five ≈ $33, all on existing plans. Search-tool fees, if any, were not checked.
  - Owner time: about 30 minutes to judge 20 source lists.

## 8. Job 3: Ordinary buildings

- **Receives:** the building's footprint, the job-2 checklist and storable photos, and the shared kit catalogue (what parts and numbers the form allows).
- **Produces:** a filled form: kit family, window grid per side (columns, rows, spacing), door positions, roof type and pitch, colours, materials. Only for photographed sides; unphotographed sides stay plain.
- **Scoring:**
  - program: form valid, numbers in range, parts exist in the kit, nothing added to unphotographed sides, the fit test passes;
  - visual QA (the winner of 6.4a, from a different family than the author): match to photo;
  - owner: spot-check a sample, and vote blind where two models both pass.
  - Measures: first-try program pass rate, rounds to pass visual QA (max 3), cost per building.
- **Test set:** 12 buildings: 4 plain (box, flat roof, regular grid), 5 medium (two wings, mixed openings), 3 hard (irregular openings, mixed roof).
- **Prerequisites:** the form and kit format (does not exist yet; designed first, with job 4), the program checks, the winner of visual-QA (a).
- **Candidates:**
  - strong: `claude-opus-5-5` [today]: led spec-driven modelling on Frontier3DBench; `gpt-6.1-sol` [today];
  - cheap: `claude-sonnet-5-5` [today], `gpt-6.1-terra` [today], `claude-haiku-5-5` [today], `gpt-6-luna` [today], `gemini-3.8-flash` [gateway];
  - wildcard: `deepseek/deepseek-v4.1-flash` [gateway]: 4th on Frontier3DBench at a fraction of the price.
  - This is filling numbers from photos. A cheap model may well win here, which is the point of running it.
- **Cost (estimate):** per attempt about 40,000 input (photos ≈ 8,000, kit catalogue ≈ 20,000, instructions ≈ 12,000) and 6,000 output; assume two attempts per building, 24 attempts per model.
  - Opus: 24 × (0.04 × 4 + 0.006 × 20) = 24 × $0.28 = $6.72
  - Sonnet and Sol: 24 × $0.14 = $3.36 each
  - Terra: 24 × $0.07 = $1.68; Gemini 3.8 Flash: 24 × $0.0525 = $1.26
  - Haiku and Luna: about $0.17 each
  - Visual QA judging of all attempts: about 190 checks × $0.04 ≈ $8.
  - Total ≈ $25. Render time is local.

## 9. Job 4: Kit design

- **Receives:** photos and footprints of 10–20 buildings believed to share a family.
- **Produces:** the family's form: which parts, which numbers, which variants; plus a few example instances.
- **Scoring:** program: the form can express every example; owner: blind review of two or three designs; later, the real test is how many buildings the family covers without one-off changes, which shows only over weeks.
- **My view:** this job is too rare for a statistical shootout. Two or three cases cannot rank models. Default to the strongest model, with an independent reviewer. At most, run one blind side-by-side of two designs for the first family, to learn the owner's taste.
- **Prerequisites:** the form and kit format's general rules (harness work, strongest model, not shot out).
- **Candidates:** `claude-fable-5-2` [today], `claude-opus-5-5` [today], `gpt-6.1-sol` [today]; `gpt-6-astra` [today] as wildcard. No cheap tier.
- **Cost (estimate):** per session about 3M input tokens (90% cache reads) and 150,000 output.
  - Opus: 0.3 × 4 + 2.7 × 0.20 + 0.15 × 20 = $4.74
  - Fable: 0.3 × 8 + 2.7 × 0.20 + 0.15 × 40 = $8.94
  - Sol: 0.3 × 2 + 2.7 × 0.10 + 0.15 × 10 = $2.37
  - Two families × three models ≈ $32.

## 10. Job 5: Landmarks

- **Receives:** the landmark's footprint, all storable photos of every side, the job-2 checklist, the fixed model interface.
- **Produces:** a free-form model (code or declarative file) through the stage gates: grey form, then openings and base, then fit.
- **Scoring:** program: fit test, size and weight limits; visual QA as a helper; **the owner's blind vote decides.** Follow the source project's protocol (section 3).
- **Test set:** 2 landmarks, one simple, one hard. More is not affordable in owner time.
- **Prerequisites:** the capture tool with fixed cameras and lighting, the comparison page, the model interface.
- **Candidates:** `claude-opus-5-5` [today], `gpt-6.1-sol` [today], `gpt-6-astra` [today]; wildcards `claude-fable-5-2` [today] and `gemini-4-carbon` [gateway; needs an agent route, untested]. Public benchmarks put Sol, Astra and Opus 5.5 close together; no cheap tier.
- **Cost (estimate):** per session about 8M input (90% cache reads) and 300,000 output.
  - Opus: 0.8 × 4 + 7.2 × 0.20 + 0.3 × 20 = $10.64
  - Sol: 0.8 × 2 + 7.2 × 0.10 + 0.3 × 10 = $5.32
  - Astra: 0.8 × 10 + 7.2 × 1 + 0.3 × 50 = $30.20
  - Fable: 0.8 × 8 + 7.2 × 0.20 + 0.3 × 40 = $19.84
  - Two landmarks × three models (Opus, Sol, Astra) ≈ $92; with Fable ≈ $132.
  - Owner time: about 30 minutes per landmark to vote.

## 11. Job 6: Terrain pieces

- **Receives:** the spot (map features, lidar ground around it, the automatic ground's failure there), the build rules, the declarative file format.
- **Produces:** a small declarative file of prisms, faces and ground patches.
- **Scoring:** mostly program:
  - file valid and obeys the build rules;
  - edges meet the surrounding ground within tolerance (largest gap along the boundary);
  - no holes, no overlaps;
  - player can walk across or past it;
  - then visual QA (b) and (c), and owner spot-check.
  - The one existing example took about 75 minutes of agent time for the piece, about 42 of them waiting on builds, most of it once-only work on the mechanism; the four review rounds on the rules came afterwards and are a separate, once-only cost (docs/HANDOFF.md). Rounds to pass is the key measure here.
- **Test set:** 5 spots: the existing example (known good answer), a tunnel mouth, a bridge end, a retaining wall, one spot of the owner's choosing.
- **Prerequisites:** the file format and rule checker stable (the first example exists); a program that measures the ground seam.
- **Candidates:** strong `claude-opus-5-5` [today], `gpt-6.1-sol` [today]; cheap `claude-sonnet-5-5` [today], `gpt-6.1-terra` [today]; wildcard `deepseek/deepseek-v4.1-flash` [gateway].
- **Cost (estimate):** per session about 4M input (90% cache reads), 150,000 output.
  - Opus: 0.4 × 4 + 3.6 × 0.20 + 0.15 × 20 = $5.32
  - Sonnet and Sol: 0.4 × 2 + 3.6 × 0.10 + 0.15 × 10 = $2.66 each
  - Terra: 0.4 × 1 + 3.6 × 0.05 + 0.15 × 5 = $1.33
  - Five spots × four models ≈ $60.

## 12. Job 7: Props

- **Receives:** one or two storable photos or a description of a small object (bin, bench, bollard, sign, hydrant), its real size, the size and weight limits.
- **Produces:** a model file (glTF/GLB) or a declarative/procedural description.
- **Two routes, compared in one shootout:**
  - an LLM writes the prop as code or a declarative file;
  - a dedicated 3D generator makes a mesh from a photo, then a program reduces and cleans it.
- **My view:** for simple hard-surface props an LLM route may be enough and stays editable. For curved or organic props a dedicated generator will likely look better. Its weak points are triangle count, topology, true scale and licence terms. DesignArena's Blender board already ranks Meshy 7.1 close to the best LLMs.
- **Scoring:** program: triangle and texture limits, true size within tolerance, single clean mesh, no open edges, GLB loads; visual QA (a) against the photo; owner blind vote on a sample.
- **Test set:** 10 props: 4 simple boxes and cylinders, 4 medium, 2 organic or curved.
- **Prerequisites:** prop size and weight limits, a GLB import and check step, licence notes.
- **Candidates:**
  - LLM route: `claude-opus-5-5` [today], `gpt-6.1-sol` [today], cheap `claude-sonnet-5-5` [today], `gpt-6.1-terra` [today];
  - generator route: Meshy `meshy-7.1` [account; API needs a paid plan], Tripo H3.1 [account].
  - Not usable on the owner's hardware: TRELLIS.2 (NVIDIA 24 GB, Linux) and Hunyuan3D 2.1 (about 29 GB GPU memory). Hunyuan3D's licence also excludes the EU, UK and South Korea.
- **Cost (estimate):**
  - LLM route: per prop about 0.5M input (mostly cached) and 40,000 output. Opus 0.05 × 4 + 0.45 × 0.20 + 0.04 × 20 = $1.09; Sol 0.05 × 2 + 0.45 × 0.10 + 0.04 × 10 = $0.55. Ten props each ≈ $16.
  - Meshy: 30 credits textured + 5 remesh = 35 credits × $0.02 = $0.70 per prop; 10 props × 2 tries = $14, inside one $20 month.
  - Tripo: 30 + up to 40 retopology = 70 credits × $0.01 = $0.70; 20 tries = $14.
  - Total ≈ $50 including one month of one subscription.

## 13. Job 8: Textures

- **Receives:** a material description (from job-2 notes), one storable photo for colour only, target size.
- **Produces:** a tileable image (and, if the route allows, normal and roughness maps).
- **Scoring:** program first:
  - tiles: the edges match when the image is wrapped (difference across the wrap seam);
  - no painted-in sun: no strong low-frequency brightness slope, no directional shadow pattern;
  - not a copy: no near-duplicate of any reference photo (image similarity check);
  - size and format right.
  - Then the texture is applied in game at play distance; visual QA (a) and owner vote, blind.
- **Test set:** 10 materials (brick, stucco, concrete, asphalt, metal siding, wood, roof membrane, painted plaster, two odd ones); 4 images per material per model.
- **Prerequisites:** the surface-methods milestone (texture slots in the material system), the program checks.
- **My view:** some materials (concrete, asphalt, plain paint) may be better as procedural shaders written by an LLM than as generated images: they tile by construction and carry no baked light. Include that as a wildcard route.
- **Candidates:** `gpt-image-2` [today, through Codex]; `gemini-nano-banana-2.1` [gateway, cheapest checked]; `gemini-3-pro-image` [gateway]; `gpt-image-2.6-sunburst` [gateway]; `bfl/flux-2-pro` or `bfl/flux-3-image` [gateway]; procedural-shader route with `claude-opus-5-5` or `gpt-6.1-sol` [today].
- **Cost (estimate):** 40 images per model.
  - Nano Banana 2.1 at 2K: 40 × $0.0504 = $2.02
  - Nano Banana Pro: 40 × $0.134 = $5.36
  - gpt-image-2.6: no per-image price published; for scale, the older GPT-Image-2 high quality at 1024×1024 was $0.211, so 40 × $0.211 = $8.44
  - Total ≈ $20, plus plan usage for Codex.

## 14. Job 9: Street detail and plants

- **Receives:** an area, its map data, its dated photos and notes, the zone-rule format.
- **Produces:** placement rules (what goes where, density from slope, edges and noise, which observed species), not objects.
- **Scoring:** program: rules valid, clearance checks pass, only observed species, frame time within budget; visual QA (d) as triage; **owner's eye decides**, blind, from before/after views with the layers on and off.
- **Test set:** 4 areas: a residential street, a park edge, a parking lot, a waterfront path.
- **Prerequisites:** the surface-methods milestone (plants, decals, scatter), the zone-rule format, clearance checks, the whole-area captures.
- **Candidates:** `claude-opus-5-5` [today], `gpt-6.1-sol` [today]; cheap `claude-sonnet-5-5` [today]; wildcard `gemini-4-argon` [gateway].
- **Cost (estimate):** per session about 3M input (90% cached), 100,000 output.
  - Opus: 0.3 × 4 + 2.7 × 0.20 + 0.1 × 20 = $3.74
  - Sol and Sonnet: 0.6 + 0.27 + 1.0 = $1.87 each
  - Four areas × three models ≈ $30. Owner time about 40 minutes.

## 15. Not shot out

- **Work on the harness itself** (pipeline rules, formats, code review): stays on the strongest model.
- **Kit design** (job 4): see section 9; at most one blind side-by-side.
- **Whole-area believability as a final judge:** the owner decides; models only triage.

## 16. Sequence

| When | Harness milestone | Shootout | What it unblocks |
|---|---|---|---|
| Now | Issue tree and photo-evidence labels exist | **S1: visual QA (a), (b), (e)** with known answers from the source project's rejected shapes and review history, plus seeded defects. Build **matched view capture**, the labelling page and the scoring script first; the first dry run (27 cases) came before matched views. | A trusted reviewer for every later shootout; the cheap-first-pass decision |
| Now, in parallel | Same | **S2: photo finding, with visual QA (f)** | Photos with their position and heading for matched views; source lists and checklists for building authors |
| Before S1 if Gemini or DeepSeek should compete | Owner decides on a gateway key and spend cap | None | Third model family as reviewer; cheap Google and DeepSeek candidates |
| Next | Building form and kit format designed (job 4 by strongest model, not shot out) | **S3: ordinary buildings**, then **visual QA (c)** | A default for the bulk of buildings, the biggest token spend |
| With the first terrain fixes | Terrain-piece format and rule checker stable | **S4: terrain pieces** | A default for hand-made ground parts |
| With the first landmark | Capture tool and comparison page | **S5: landmarks** (owner vote) | A default for hero buildings |
| When streaming detail levels land in the template | Replayable camera paths | **visual QA (g)** | Automated pop-in and seam checks |
| Surface-methods milestone | Texture slots, plants, decals, scatter | **S6: textures**, **S7: street detail with visual QA (d)**, **S8: props** | Defaults for surfaces and street content |
| Whenever a new model appears | — | Re-run only the affected job's kept set | Updated defaults |

## 17. Summary table

Routes: today = Claude Code or Codex CLI now; gateway = Vercel AI Gateway once a key exists; account = new account; local = download needed.

| Job | Strong | Cheap | Wildcard | Route of non-today candidates | Prerequisite |
|---|---|---|---|---|---|
| 1a Match to photo | claude-opus-5-5, gpt-6.1-sol, gemini-4-carbon | claude-haiku-5-5, gpt-6.1-terra, gpt-6-luna, gemini-3.8-flash, deepseek-v4.1-flash | claude-fable-5-2, gpt-6-astra, Qwen3.8-27B / Gemma 4 | Gemini, DeepSeek: gateway; Qwen, Gemma: local | Matched view capture, declared stage per case, labelling page |
| 1b Broken things | claude-opus-5-5, gpt-6.1-sol | claude-haiku-5-5, gpt-6.1-terra, gemini-3.8-flash | — | gateway | Geometry program checks |
| 1c Fit | claude-opus-5-5, gpt-6.1-sol, gemini-4-carbon | gpt-6.1-terra, gemini-3.8-flash | — | gateway | Context captures, numeric checks |
| 1d Area believability | claude-opus-5-5, gpt-6.1-sol, gemini-4-carbon | — | — | gateway | Street detail exists; owner decides |
| 1e Before/after | (pixel diff) | claude-haiku-5-5, gpt-6-luna, gemini-3.8-flash | — | gateway | Deterministic capture |
| 1f Right photo | claude-opus-5-5, gpt-6.1-sol, gemini-4-carbon | gpt-6.1-terra, gemini-3.8-flash | — | gateway | Photo labels, footprint lookup |
| 1g Motion | gemini-4-carbon (video) | gemini-3.8-flash (video) | Opus or Sol on frame pairs | gateway | Detail levels, replayable paths |
| 2 Photo finding | claude-opus-5-5, gpt-6.1-sol | claude-sonnet-5-5, claude-haiku-5-5, gpt-6-luna | gemini-4-argon | gateway (untested agent route) | Allowed-source list, checklist format |
| 3 Ordinary buildings | claude-opus-5-5, gpt-6.1-sol | claude-sonnet-5-5, gpt-6.1-terra, claude-haiku-5-5, gpt-6-luna, gemini-3.8-flash | deepseek-v4.1-flash | gateway | Form and kit format, visual-QA winner |
| 4 Kit design | claude-fable-5-2, claude-opus-5-5, gpt-6.1-sol | — | gpt-6-astra | — | Form rules; not a statistical shootout |
| 5 Landmarks | claude-opus-5-5, gpt-6.1-sol, gpt-6-astra | — | claude-fable-5-2, gemini-4-carbon | gateway (untested agent route) | Capture tool, comparison page |
| 6 Terrain pieces | claude-opus-5-5, gpt-6.1-sol | claude-sonnet-5-5, gpt-6.1-terra | deepseek-v4.1-flash | gateway | Format and rule checker, seam measure |
| 7 Props | claude-opus-5-5, gpt-6.1-sol | claude-sonnet-5-5, gpt-6.1-terra | meshy-7.1, Tripo H3.1 | account | Size limits, GLB checks, licence notes |
| 8 Textures | gpt-image-2, gpt-image-2.6-sunburst, gemini-3-pro-image | gemini-nano-banana-2.1 | flux-2-pro / flux-3-image; LLM procedural shaders | gateway | Surface methods, tiling/shadow/copy checks |
| 9 Street detail | claude-opus-5-5, gpt-6.1-sol | claude-sonnet-5-5 | gemini-4-argon | gateway | Surface methods, zone rules, clearance |

Rough one-time cost of every shootout at list price: about $26 (1a) + $25 (1b) + $13 (1c) + $3 (1d) + $1 (1e) + $10 (1f) + $1 (1g) + $33 (2) + $25 (3) + $32 (4, if run) + $92 (5) + $60 (6) + $50 (7) + $20 (8) + $30 (9) ≈ **$420**. Most of it draws on the existing Claude and ChatGPT plans. Cash through the gateway or new accounts would be roughly $60–100, depending on how many Gemini and DeepSeek candidates run. All figures are estimates from assumed token counts.

## 18. Open questions for the owner

1. **Gateway key.** Set up a Vercel AI Gateway key (or linked-project token) so Gemini, DeepSeek and others can compete? If yes: free tier only (limited models, lower rate limits) or buy credits?
2. **Spend cap.** What cash cap per shootout, and per month, should the gateway budget enforce? (It is a soft cap.)
3. **New accounts.** Approve a Meshy or Tripo paid month for the props shootout, or skip the generator route for now?
4. **Local models.** Approve downloading one open-weights vision model (Qwen3.8-27B or Gemma 4) to test free local visual QA?
5. **Owner time.** How many cases are you willing to label or vote on per shootout? The plan assumes about 40 cases per visual-QA sub-job (two 20-minute sittings) and about 30 minutes per owner-voted shootout.
6. **Photos for kept test sets.** Kept sets need storable photos. Can your own photos form the core of the visual-QA test set?
7. **Source project's history.** Confirm that your past rejections and review verdicts may serve as known answers (labels stay private).
8. **Subscription versus cash.** Today's candidates draw on plan limits. Is plan usage on a shootout acceptable, or should shootouts run through the gateway for exact cost figures?
9. **Licences.** Do generated-asset licences matter (would the world or template ever be published)? It affects Meshy's free tier, Tripo and Hunyuan3D.

## 19. Could not verify

- Tripo's pricing page and terms (blocked); its API page gave versions and credit costs but no licence.
- Rodin pricing and licence.
- Hunyuan3D 3.x: no open release found; 2.1 is the latest confirmed.
- Qwen3.8-27B and Gemma 4 details come from secondary sources, not official model cards.
- Mistral model ids and prices on Mistral's own pages; gateway listings used instead.
- The size of the gateway's monthly free credit.
- Per-image prices for gpt-image-2.6, FLUX, Seedream and Recraft.
- Image token counts for non-Anthropic models; estimates use the Anthropic count.
- The gateway's DeepSeek price versus DeepSeek's own page.
- `openai/gpt-6-sol` appears in the gateway catalog but not on OpenAI's models page.
- The 3DCodeBench leaderboard figure and the DesignArena 3D Design board table.
- Whether non-Anthropic models work well inside Claude Code through the gateway.

## Sources (all checked 2026-11-14)

Models and prices:

- Anthropic models overview: https://platform.claude.com/docs/en/about-claude/models/overview
- Anthropic pricing: https://platform.claude.com/docs/en/about-claude/pricing
- Anthropic vision (image tokens): https://platform.claude.com/docs/en/build-with-claude/vision
- Claude Code model configuration: https://code.claude.com/docs/en/model-config
- OpenAI models: https://developers.openai.com/api/docs/models
- OpenAI pricing: https://developers.openai.com/api/docs/pricing
- OpenAI model pages: https://developers.openai.com/api/docs/models/gpt-6.1-sol , https://developers.openai.com/api/docs/models/gpt-6.1-terra , https://developers.openai.com/api/docs/models/gpt-6-luna , https://developers.openai.com/api/docs/models/gpt-6-astra
- OpenAI image generation guide: https://developers.openai.com/api/docs/guides/image-generation
- Codex models: https://learn.chatgpt.com/docs/models
- Codex image generation: https://learn.chatgpt.com/docs/image-generation
- Google Gemini models: https://aistudio.google.com/docs/models
- Google Gemini pricing: https://aistudio.google.com/docs/pricing
- Gemini 4 model pages: https://aistudio.google.com/docs/models/gemini-4-carbon , https://aistudio.google.com/docs/models/gemini-4-argon , https://aistudio.google.com/docs/models/gemini-4-hydrogen
- Gemini video understanding: https://aistudio.google.com/docs/video-understanding
- DeepSeek pricing: https://api-docs.deepseek.com/quick_start/pricing
- Mistral pricing and models: https://mistral.ai/pricing , https://docs.mistral.ai/getting-started/models/models_overview/
- Qwen3.8-27B (secondary): https://www.eweek.com/news/alibaba-qwen3-8-27b-license-apac-china/
- Gemma 4 (secondary): https://thenextweb.com/news/google-gemma-4-open-models-apache-2-launch

Vercel AI Gateway:

- Overview: https://vercel.com/docs/ai-gateway
- Pricing: https://vercel.com/docs/ai-gateway/pricing
- Rate limits: https://vercel.com/docs/ai-gateway/rate-limits
- OIDC authentication: https://vercel.com/docs/ai-gateway/authentication-and-byok/oidc
- Inputs and tools: https://vercel.com/docs/ai-gateway/inputs-and-tools
- Video input: https://vercel.com/docs/ai-gateway/inputs-and-tools/video-input
- Image generation: https://vercel.com/docs/ai-gateway/modalities/image-generation
- Model catalog: https://vercel.com/ai-gateway/models
- Coding agents: https://vercel.com/docs/ai-gateway/coding-agents
- Claude Code with the gateway: https://vercel.com/docs/ai-gateway/coding-agents/claude-code

3D generators:

- Meshy pricing: https://www.meshy.ai/pricing
- Meshy API: https://www.meshy.ai/api
- Meshy API pricing and model ids: https://docs.meshy.ai/en/api/pricing
- Tripo API: https://developers.tripo3d.ai/
- Rodin (Hyper3D): https://hyper3d.ai/
- Hunyuan3D 2.1: https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1 and licence https://raw.githubusercontent.com/Tencent-Hunyuan/Hunyuan3D-2.1/main/LICENSE
- TRELLIS.2: https://github.com/microsoft/TRELLIS.2

Benchmarks:

- BlenderWorld: https://arxiv.org/abs/2610.23986
- Frontier3DBench: https://lab.einsia.ai/frontier3dbench
- 3DCodeBench: https://arxiv.org/abs/2606.01057
- DesignArena leaderboards: https://www.designarena.ai/leaderboard and https://www.designarena.ai/leaderboard/blender
- VideoGameQA-Bench: https://arxiv.org/html/2505.15952v2
- DiffSpot: https://arxiv.org/abs/2605.29615
- VLM-SubtleBench: https://arxiv.org/abs/2603.07888
