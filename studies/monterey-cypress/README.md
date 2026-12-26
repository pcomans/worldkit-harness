# Monterey cypress

The seeded Blender study from WorldKit's [asset library](https://github.com/pcomans/worldkit-assets/tree/4f95aa5a50355dccfab4597db7b3eb6635063b88/studies/monterey-cypress)
grows young leaders and spreading mature crowns with wind-shaped tiers, bare inner limbs,
cones and clawed bark. The source there includes the original references and review sheets.
Seeds 1–3 are the existing game models, with modelled trunk diameters of 17.8, 69.4 and 122.9 cm.

The original study sampled 1,694 Monterey cypresses in the DataSF street inventory.
It used the distribution of trunk sizes and planting sites to set the size
anchors and street pruning. The counts in later inventories can differ.

Run `node tools/tree-models.mjs --species=monterey_cypress --budget-min=10`
from the repository root to grow and export the three specimens again.
From this directory run `"$WK_PYTHON" -B -m unittest test_growth` for the structural checks.
