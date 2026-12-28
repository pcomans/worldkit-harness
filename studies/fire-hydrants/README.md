# San Francisco's fire hydrants

Two models for the street, made in Blender by one script: the ordinary
hydrant and the high-pressure one. The build paints them
(`pipeline/lib/object-models.mjs`, `HYDRANTS`), so a colour is no new model.

```sh
"$WK_PYTHON" studies/fire-hydrants/hydrants.py <asset folder> [preview.png]
```

It writes `models/street-objects/fire_hydrant.json`, which the build reads, and
`blender/street-objects/fire_hydrant.blend`, the same models with every top
colour side by side, in the asset folder. Commit both in the asset repository
and pin it as [any other asset](../../docs/PRACTICES.md).

There is one level of detail. In the city's inventory a person has 4 hydrants
within the 100 m they are drawn at (the median, beside a hydrant), 5,100
triangles, and 19 of them, 26,000, at the most.

| Form | Triangles | Height | What it shows |
|---|---|---|---|
| `low` | 1,284 | 0.79 m | A slim barrel on a bolted ring above the walk, under a small domed cap. The big outlet looks at the street, a smaller one to the left as seen from there, the valve stem opposite, chains on the caps. |
| `high` | 1,422 | 0.91 m | A stout barrel, three capped outlets on chains and a wide stepped bonnet with its bolts and valve nuts. |

## Evidence

San Francisco has two hydrant networks. The high-pressure one, built after the
1906 fire, has its own mains, and its hydrants are taller and stouter. Their
tops are blue, red or black for the tank or reservoir that feeds them (San Francisco
Public Utilities Commission, Emergency Firefighting Water System fact sheet,
24 February 2026).

The forms come from Street View pictures of 2011 to 2026 at 90 of the
published high-pressure positions, seen on 27 December 2026, and from pictures
of the city's hydrants on Wikimedia Commons. They were looked at, not copied: no picture is here
or in the model.

- **Sizes** are read off people, curbs and signs beside the hydrants, so they are
  good to a few centimetres, not measured.
- **The ordinary hydrant** has several makes. The one modelled follows four seen
  from close by South of Market in Street View of February 2025 and September 2026, compared with the game's own
  pictures of the same spots. The other makes are not modelled.
- **Wear, stickers and the rare green or silver hydrant** are left out.
