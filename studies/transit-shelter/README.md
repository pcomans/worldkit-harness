# Wave roof transit shelters

One Blender family for a shelter with a translucent wave roof, a bolted
frame and clear wind screens. The dimensions are in metres. The origin is
the centre of the roof projected onto level ground, Z is up and the open
boarding edge faces negative Y.

Use the Blender Python environment in [paths.example.sh](../../paths.example.sh).
From this directory, choose a fresh output folder for each model. The script
starts an empty scene and writes `shelter.blend`. Add `--render` for the
four levels from a fixed camera and a close view of the connections.

```sh
"$WK_PYTHON" -B test_shelter.py
"$WK_PYTHON" -B render.py "$WK_SCRATCH/sidewalk" --length 4 --depth 2 --bays 3
"$WK_PYTHON" -B render.py "$WK_SCRATCH/platform" --length 5.5 --depth 1.3 --bays 4 --opal --panel 0
```

Each bay adds a roof crest and a glazed span. The end case takes
`--panel -1` for left, `0` for absent or `1` for right, seen from the
boarding side. The bench shifts away from the case. Use `--no-bench` where
seating is separate. The transit diagram is fictional. The frame sections,
fasteners, roof profile and finish are estimates.

Each detail level is a separate collection. LOD 0 carries the fixings and
rolled edges. LOD 1 retains the seat slats and simplified diagram. LOD 2
keeps the frame, sills and seating. LOD 3 reduces the roof further and
omits the sills. Studio lighting, floor and cameras are separate.

This is an authoring study. Placement, platform railings, site clearance,
collision and switching in the player are outside the model. The tests
check the evaluated extents and the selected features across levels.
