"""Estimate wall bases and side supports again against reconstructed, segmented host roofs."""

import numpy as np
from crest import fit_mode, setup
from field import home, read, save
from host import record
from ledge import materialize
from mount import materials, mount
from solids import generate
from treatment import identical_land


def build(reference, key, host, support):
    meta = read(home / "model" / (reference + ".json"))
    opts = meta["method"]
    source = np.load(home / "model" / (reference + ".npz"))
    blind = opts.get("evidence", {}).get("map", False)
    if blind:
        p = dict(np.load(home / "graphs/plan.npz"))
        unmounted = dict(source)
    else:
        prepared = setup()
        p, s = prepared[:2]
        unmounted = fit_mode(*prepared, **opts, mount_base=False)
    assert np.array_equal(source["xy"], unmounted["xy"])
    label = key + "base"
    rule = "map" if blind else "skirt"
    if not (home / "model" / (label + ".json")).exists():
        f = (
            unmounted
            if blind
            else mount(unmounted, s, materials(unmounted, p, variant=host))
        )
        assert identical_land(f, source)
        record(label, p, f, dict(opts, support=rule))
        file = home / "model" / (label + ".json")
        save(file, dict(read(file), hostVariant=host, landSource=reference))
        generate(label)
    if not (home / "model" / (key + ".json")).exists():
        materialize(label, key, support)
