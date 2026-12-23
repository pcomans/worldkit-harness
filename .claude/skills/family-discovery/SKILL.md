---
name: family-discovery
description: Survey an area for building recognizability, propose which buildings to model together from dated photos, or match a building to an existing WorldKit family.
---

# Building family discovery

Use configured discovery services, including Browserbase captures and
AI Gateway embeddings, without asking for cost approval. Track usage and
cost where the calls are made and respect any budget the user sets.
New accounts and plan changes still require approval.

## What belongs together?

For an area survey, choose the sample independently of existing generators
and their members. What would you group if the registry were empty?
Compare identified buildings in dated photos. Look for the construction
that makes them recognizable, including patterns no generator covers yet.
Adjacent outlines may show one continuous facade.

A small group can be clear from photos alone. For an area-wide search,
pair the mapped IDs with [dated references and index coverage](references/index.md).
For each clear building, reuse a current architectural description and
embedding or fill the gaps within any user-set budget.
The full index includes unassigned buildings. Catalogue answers are useful
leads too. Judge the candidates together from their photos. For a blind
benchmark, record the photo groups before seeing either ranking.

Show what repeats and varies in dated views where the buildings are
identifiable. Favor strong matches. Account for the requested area, including
clear buildings left unmatched and uncertain buildings left grey. Separate
work still to do (unsearched or unreviewed) from evidence gaps after a
search. A census alone leaves the visual survey incomplete.

A discovery-only request ends with the proposal.
Leave place inputs unchanged and skip geometry generation, world builds
and texture imports.

## What can we reuse?

Assess generator fit after forming the groups. For a request about a
specific building or a named family, start here directly.

For reuse across places, default to an architect’s description and its
[OpenAI embedding](references/index.md). What would another modeler need
to reconstruct the silhouette and street elevation? A bay that starts
above a shop and turns the cornice is a stronger clue than a list of
window types. Preserve uncertainties. Omit names, addresses and guesses
about membership.

Use the index’s `--members` search for indexed examples of existing families.
Compare their photos and the [registered designs](../../../pipeline/families/index.mjs).
A nearest match can still be a poor fit. Can ordinary parameters preserve
the defining features of even the least similar member? Recommend reuse,
an extension, a new family or leaving the building unmatched.

## When modeling is in scope

Judge recognizability at player height. Say which matches are partial and
what someone familiar with the street would miss. A cheap preview in context
can reveal a shared omission while the design is still easy to change.

See [authoring](../detailed-content/SKILL.md) and
[visual review](../human-visual-review/SKILL.md).
