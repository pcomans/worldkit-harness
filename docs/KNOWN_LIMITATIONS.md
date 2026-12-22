# Known limitations

Limits the harness has today that stand between it and its goals. A design
may not add one or make one here harder to lift (AGENTS.md, Core tenets).
An entry leaves this file when the limit is lifted.

## World size

A world reaches about 84 km each way from its anchor at a 40 km view, and
131.072 km in principle. It is the one known gap to global scale.

Not checked: this entry was moved from AGENTS.md as it stood. The section
it cited (docs/LEARNINGS.md, The grid and the anchor) does not exist, and
the figures have not been measured again. `pipeline/lib/projection.mjs`
relies on the 84 km figure for its error bound.
