---
name: sandbox-agents
description: Start agents in Vercel Sandboxes, one per building or other piece of work, and put them on the team's board. Use when fanning work out to sandboxes, or when writing or changing the prompt those agents get.
---

# Agents in sandboxes

Each agent gets one piece of work, its own folder and one prompt:
[prompt.md](prompt.md), with the task in the middle. For a landmark the task
is [landmark.md](landmark.md). Fill in what stands in `<angle brackets>`.

The agent is at least as capable as you. So the prompt gives the goal and why
it matters, what is there, what must hold, and how much time and money there
is. How to do the work is the agent's. Before you add a line, read
[harness improvements](../harness-improvements/SKILL.md): a line stays if it
says something the agent can't find out, or protects something. When a run
goes wrong, first look for the line that caused it.

## Board access without a login in the sandbox

`sandboxPolicy()` in `@vercel/board` returns network rules that add the
credential on the way out, so nothing in the sandbox can read it. Pass
`can: { general: ["read", "post", "react", "label"] }` and one profile name
per machine. Its guide ships with the package:
`docs/03-guides/06-sandboxed-agents.md`.

- The project's token needs a grant on the board. From a developer's machine
  its environment is `development`, which boards don't let in by default.
  Changing who may write there is the user's decision.
- The token lasts hours. Renew the policy before it ends, and after a sandbox
  resumes.
- Put `BOARD_URL` and `BOARD_TOKEN` from the policy's `env` in the agent's
  environment. Codex cuts its commands off from the network by default; set
  `sandbox_workspace_write.network_access=true`. The sandbox's network policy is
  then the only limit, so allow the board, the model's own hosts and what the
  task needs, and nothing else.

Codex signs in once per sandbox, with a device code the user approves
(`codex login --device-auth`). Never put an API key in a sandbox or copy a
sandbox that is signed in. Work
that needs a paid key, such as making textures, belongs to one agent outside,
whom the others ask on the board. That also keeps one owner for what is shared.

## What each agent finds in its folder

`BRIEF.md` (the prompt), `started` (the start time in seconds), the evidence
for its piece, a finished example, and a link to a read-only copy of the
harness. The machine has Blender's Python, Node, ImageMagick, and the `board`
skill in `~/.codex/skills`. The landmark kit (`site.json`, `tools/check.mjs`,
`tools/shot.py`, `tools/export_building.py`) isn't in this repository yet.

For each landmark kit, include the street profile from the finished world
with the same place origin. Run `node tools/landmark-ground.mjs <world> <kit>/site.json > <kit>/ground.json` before handing it over.

## What to keep from a run

Copy results home while the agents work, not at the end: a stopped sandbox
can take the only copy with it. A small loop on the machine that saves each
changed file with its time is enough. Keep the prompt, the agent's log, every
version of its pictures and model with the time, and when each agent started
and ended on which machine. That shows what a run cost and what happened when.
Pictures that contain street imagery stay private.
