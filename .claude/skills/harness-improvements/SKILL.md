---
name: harness-improvements
description: "Read before changing the harness itself: the rules in AGENTS.md or CLAUDE.md, a skill, a prompt or brief for another agent, or a tool, check or test that steers how agents work. Points to Anthropic's article on unhobbling agent harnesses and says how we apply it here."
---

# Harness improvements

Before you change how agents work in this repository, fetch and read the
article whole:

**Unhobbling agent harnesses**, Lance Martin, Anthropic, 2026-12-08:
<https://claude.dev/blog/unhobbling-agent-harnesses/>

Its argument, in our words: structure added to a harness to patch an older
model's weakness keeps costing time and tokens after models improve, and
can make results worse. So a harness is improved by taking structure out
as often as by adding to it.

## How we apply it here

- When we add to the harness, we take care not to hobble the next agent.
  It will be at least as capable as we are, so everything is built to
  keep its autonomy: say what is offered and what must stay true, and
  leave how to it.
- The harness is proven tools and best practices an agent can pick up,
  not a script it must follow.
- Before adding a rule, a check or a tool, ask what it protects: the data,
  the repository, the machine, the user's decisions, the product's
  correctness. What protects one of these stays (the Hard rules, the
  machine lock, the fetch limits). What only replaces an agent's judgment
  is not added, and is a candidate for removal where it exists.
- A fault in how an agent worked is not by itself a reason for a new rule:
  first look for the rule or tool that caused it.
- Each change is a hypothesis. Where you can, give an agent the same
  request before and after and compare what it does first and how long it
  takes to reach the work.
