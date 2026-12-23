# Building and block checks

Run the checks the change can break. Where a check is missing, evaluate the result directly and identify what remains unverified.

- **Fit and play:** walls reach the ground; a visible top 1 m or more above the ground has collision within 1 m under it; the player can walk up to each side; each walkable flight is walked up and down across speeds and approach angles, in the whole play-through (AGENTS.md, Done is in the built world; a jetpack or contact alone does not show walkability); walked surfaces stay under about 40 degrees.
- **Defects:** broken or missing surfaces, faces seen from behind, see-through gaps (rays into the shell), sky where the building should hide it, floating parts, clipping parts, coplanar flicker, stray lines under eaves, at roof edges and at joints. A count is a list to look at, not a score. Whatever no check covers, the visual review works through this same list by eye.
- **Completeness (advisory):** no identified entrance; a facade with no openings; a roof outline far from the footprint (allowing for courtyards, overhangs and setbacks); one side detailed beside unfinished visible ones (a side with no photo is expected). A flag triggers a comparison with the dated photos, then a fix or a recorded exception; it is not a rejection. Missing or reversed roof triangles are a blocking defect.
- **Clearance** of placed objects from buildings, doors, steps, roads and water edges.
- **Determinism and locality:** two builds give the same tile hashes; a block's tiles depend only on its inputs.
- **Budgets** per cell and level.
