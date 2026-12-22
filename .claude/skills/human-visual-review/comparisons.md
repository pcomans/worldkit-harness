# Blind comparisons and AI judging

## Design the comparison

Decide what counts as better before looking at the renders. For terrain,
look for continuous playable streets, grounded buildings, plausible slopes,
crisp real grade breaks and unintended holes. Separate material and lighting
differences from geometry. A checkerboard locates exposed background. A red
diff locates pixel changes. Neither establishes which image is correct.

Freeze a representative sample before evaluating candidates. Include normal
streets, different elevations and viewpoints. Keep known defects and positive
controls as a separate group so oversampling them does not decide the winner.
Match camera, framing, rendering and world coverage across builds. Keep IDs
tied to actual frame versions. New renders get a new review or explicit links
to prior evidence. Never silently transfer votes to changed images.

Hide build identities and randomize sides. Compare the same location. Cover
every candidate before repeating pairs where possible. State the planned
number of judgments, show progress and **stop at that number**. Offer more
rounds explicitly. A full round robin needs n(n−1)/2 comparisons per view.

## Make judging easy

Start head-to-head reviews with one image filling the available screen.
Offer native fullscreen on a user gesture. Left and right switch between
aligned frames without voting. Provide a visible pick button and Enter to
choose the displayed frame. Offer D for red differences, H for matched
hole diagnostics where applicable, and undo. Show which side is selected.
Wait for both frames to load and ignore shortcuts while typing.

Keep optional image comments attached to the frame across pairings.
Label pair-specific notes separately. Preserve the raw choices and order.
Offer both good, both bad, no preference and can't tell. The first three
can count as Elo draws while retaining distinct quality labels. Exclude
can't tell from scoring and distinguish it from unanswered. Flag both bad
for inspection even if one build wins overall. Calculate acceptance only
where absolute quality was labeled. A win alone says nothing about acceptance.

## Judge with or without a person

Give independent judges the same rubric, matched images and diagnostic
access. Hide filenames, prior votes, comments, metrics and other judges'
answers. Record model, prompt, resolution, presentation order, verdicts and
confidence. Lock predictions before reading human votes. Include some
side-swapped repeats to measure consistency, scored separately.

When human votes exist, compare on the same pairs. Report counts and
denominators for exact agreement including ties, opposite winners, missed
ties, abstentions and agreement when both chose a side. Report coverage
alongside accuracy for any confidence filter. Separate ordinary and
diagnostic views. Compare against human repeatability when available.
Reserve fresh locations to test any rule tuned on prior votes.

Without human labels, report model agreement and repeatability as such.
Agreement alone cannot establish human preference. Use the rankings to
shortlist. Keep disagreements, severe defects, uncertain cases and a random
sample of agreements available for audit. Honor the user's decision boundary
for visual acceptance. Show regressions beside their captured references.

Report raw wins, losses, ties, exclusions and direct comparisons alongside
Elo, including starting rating, K and vote order. Treat small leads cautiously.
Check missing geometry, collision and traversal independently of preference.
