"""Single integrated experimental fit. Only the supplied map and derived survey products."""

import os
import sys
import time
from pathlib import Path

root = Path(__file__).resolve().parent


def restrict():
    # Catch accidental reference reads in the Python fit. This is an audit assertion,
    # not a claim of OS isolation. The writer and evaluator run as separate processes.
    study = str(root)
    island = str(root.parent)
    bad = [
        study + "/" + p + "/"
        for p in (
            "evaluation",
            "measure",
            "reports",
            "checks",
            "review",
            "player",
            "literature",
        )
    ]
    bad.extend(island + "/" + d + "/" for d in ("connected", "collision"))

    def deny(event, args):
        if event == "open" and isinstance(args[0], (str, bytes, os.PathLike)):
            p = os.path.realpath(os.fsdecode(args[0]))
            if p.startswith(island + "/") and (
                any(p.startswith(x) for x in bad)
                or p.endswith(
                    ("/geometry.bin", "/meshes.tsv", "/ref.bin", "/collision.bin")
                )
            ):
                raise PermissionError("out-of-scope study input " + p)
        if event == "import" and args[0] in (
            "reference",
            "face_reference",
            "planes",
            "occ",
            "hostcache",
            "native",
            "accounting",
            "pair_range",
            "original",
            "roofscore",
            "volume_base",
            "test_scene",
            "contacts",
        ):
            raise PermissionError("fit cannot import " + args[0])

    sys.addaudithook(deny)


def height_policies():
    """New dictionaries for each fit. The CLI and staged solver use the same choices."""

    def guarded(**layers):
        return {"layers": layers, "shared": {}, "bends": True}

    return {
        "support": {},
        "rules": {"height": {"policy": "rules"}},
        "map": {"map": True},
        "guarded": guarded(),
        "through": guarded(through=True),
    }


def grade_settings(fine_trend):
    """Record both terrain fits and the costs used to select whole patches."""
    smooth = {
        "short": 4.0,
        "long": 14.0,
        "prior": 0.90,
        "unknown": 0.55,
        "far": 0.0,
        "confidence": 0.6,
        "steps": 190,
        "step": 1.6,
    }
    if fine_trend:
        smooth["adjacent"] = 0.50
    coarse = dict(
        smooth,
        steps=600,
        step=2.6,
        threshold=0.012,
        prior=1.0,
        long=4.5,
        short=1.0,
        far=0.475,
        confidence=0.55,
        unknown=0.26,
    )
    accept = {
        "short": 1.5,
        "long": 2.0,
        "gross": 0.10,
        "unknown": 0.27,
        "outside": 0.25,
        "exit": 0.35,
        "far": 4.0,
    }
    return {
        "initial": {
            "short": 2.0,
            "long": 3.5,
            "gross": 0.32,
            "far": 2.0,
            "unknown": 0.6,
            "exit": 0.5,
            "outside": 0.35,
        },
        "smooth": smooth,
        "coarse": coarse,
        "accept": accept,
        "join": dict(accept, short=3.5, long=4.5, gross=0.4, unknown=0.65),
    }


def program(height_policy=None, *, fine_trend=False):
    if height_policy is None:
        from field import policy

        height_policy = policy["height_policy"]
        fine_trend = policy.get("fine_trend", False)
    policies = height_policies()
    if height_policy not in policies:
        raise ValueError(f"Unknown wall height policy {height_policy!r}")
    return {
        "evidence": policies[height_policy],
        "crest": {
            "jump": 1.6,
            "align": 1.9,
            "minimum": 0.96,
            "steps": 21,
            "head": {},
            "thin": {
                "distance": 1.7,
                "n": 46,
                "jump": 0.24,
                "reach": 0.16,
                "span": 0.75,
                "dense": 0.45,
                "raise_max": 5.0,
                "maxwidth": 0.45,
                "wallband": 0.12,
                "drop": 0.29,
            },
            "missing": {"span": 12.0, "maxcred": 0.67, "end": 0.42, "down": True},
        },
        "plan": {
            "xy": "both",
            "signed": True,
            "capscale": 1.06,
            "shrink": 0.50,
            "corner": 0.25,
            "strength": 1.35,
            "widthpull": 2.50,
        },
        "roof": {
            "arm": "split",
            "depth": 9,
            "min_area": 6.0,
            "score": 0.023,
            "penalty": 1.8,
            "min_step": 0.55,
            "ends": True,
            "criterion": "mixed",
            "plateaus": {},
            "quantile": 0.47,
            "minrun": 2.5,
            "limit": 24.0,
            "cuts": {},
            "cut_mode": "both",
            "observation": "q50",
        },
        "inset": {
            "lateral": {"extent": 4.4, "minlength": 0.3, "core": 0.33, "gap": 3.5},
            "mode": "both",
            "window": 0.08,
        },
        "supports": {
            "extent": 4.25,
            "continuous": {"gap": 2.6},
            "require": 0,
        },
        "local": {
            "gain": 1.65,
            "passes": 16,
            "damping": 0.1,
            "data": {"limit": 1.38, "full": 2.4, "outer": 4.95},
            "base": 0.14,
            "open_weight": 0.48,
        },
        "relief": {
            "short": 0.45,
            "long": 0.14,
            "measured": 12.0,
            "weak": 0.78,
            "contrast": 1.05,
            "iterations": 18,
            "radius": 0.29,
            "threshold": 0.38,
            "sensitivity": 0.12,
            "outer": 10.0,
            "taper": 4.0,
            "trust": 0.85,
        },
        "micro": {
            "outer": 2.8,
            "taper": 1.0,
            "short": 0.84,
            "long": 0.0,
            "measured": 0.1,
            "inner": 0.58,
            "contrast": 2.95,
            "weak": 1.0,
            "radius": 0.32,
            "sensitivity": 0.105,
            "threshold": 0.17,
            "trust": 0.05,
            "iterations": 18,
            "curve": 0.3,
            "micro": 2.4,
            "retain": 1.0,
        },
        "apron": {
            "start": 2.0,
            "width": 1.25,
            "anchor": 0.075,
            "tip": 1.08,
            "taper": 0.78,
            "hard": 0.87,
            "level": 0.8,
            "reach": 2.55,
            "require": 2,
        },
        "terrace": {
            "anchors": {"limit": 5.8, "surround": 1.35},
            "walk": {
                "steps": 43,
                "gain": 5.0,
                "weak": 0.6,
                "control": 0.06,
                "breakat": 5.0,
            },
        },
        "below": {
            "params": {
                "inner": -0.4,
                "outer": 5.0,
                "taper": 1.0,
                "radius": 1.4,
                "short": 14.0,
                "micro": 14.0,
                "long": 0.75,
                "measured": 6.0,
                "weak": 1.0,
                "contrast": 18.0,
                "sensitivity": 1.1,
                "threshold": 0.3,
                "curve": 0.25,
                "trust": 0.6,
                "iterations": 82,
                "retain": 1.0,
            },
            "mask": {"limit": 3.8, "feather": 1.5, "separation": 1.35},
        },
        "grade": grade_settings(fine_trend),
    }


def metadata(key, config):
    from field import fitting_tiles, read, save

    file = root / "geometry" / ("policy-" + key + ".json")
    a = {"survey": fitting_tiles(), "label": key, "config": config}
    if file.is_file():
        if a != read(file):
            raise ValueError("policy changed, choose new immutable name")
    else:
        save(file, a)


def prepare(key, config):
    import crest
    import ridges
    import skin
    import solids
    import swaths
    import upper_return
    from field import fitting_tiles, np, order, read

    tiles0 = fitting_tiles()
    p = dict(np.load(root / "graphs/plan.npz"))
    blind = config["evidence"].get("map", False)
    label = key + "base"
    opts = {k: config[k] for k in ("crest", "plan", "evidence")}
    # Commit the map-arm wall geometry before the rest of the world sees
    # any profiles. The map observations in survey.npz come from mapbase.
    if blind and not (root / "model" / (label + ".json")).exists():
        from field import ledger
        from map_wall import predict

        s = dict(np.load(root / "graphs/survey.npz"))
        f = predict(p, s, ledger("walls"))
        crest.record(label, p, f, opts)
    for t in tiles0:
        if not swaths.run(p, t):
            raise ValueError("missing raw data " + t)
        skin.region(t)
        ridges.region(p, t)
        upper_return.produce(t)
    if not blind and not (root / "model" / (label + ".json")).exists():
        prepared = crest.setup()
        f = crest.fit_mode(*prepared, **opts)
        crest.record(label, p, f, opts)
    model = read(root / "model" / (label + ".json"))
    if model["method"] != opts:
        raise ValueError("wrong base")
    if not (root / "geometry" / (label + ".npz")).exists():
        solids.generate(label)
    if tiles0 == order:
        f = np.load(root / "model" / (label + ".npz"))
        if not f["active"].all() or not f["ready"].all():
            raise ValueError("missing walls or survey")


def ground(key, config):
    import grade_graph
    import joincost
    import reach
    import seam
    import terrace
    import trend
    from field import fitting_tiles

    label = key + "base"
    gn = key + "Graph"
    wide = key + "Wide"
    seam.stage(label, fitting_tiles())
    if not (grade_graph.foldergraph / gn / "meta.json").exists():
        grade_graph.make(gn, label, fitting_tiles())
    if not (grade_graph.foldergraph / wide / "meta.json").exists():
        reach.extend(wide, gn)
    prefix = "patch" + key
    grade = config["grade"]
    local = prefix + "Local"
    broad = prefix + "Broad"
    safe = prefix + "Safe"
    smooth = prefix + "Smooth"
    coarse = prefix + "Coarse"

    def done(tag):
        return (grade_graph.folderresult / tag / "meta.json").is_file()

    if not done(local):
        grade_graph.propose_graph(grade_graph.loadgraph(gn), local, config["local"])
    if not done(broad):
        terrace.propose(wide, broad)
    if not done(safe):
        joincost.run(wide, local, broad, {safe: grade["initial"]})
    steps = {smooth: grade["smooth"], coarse: grade["coarse"]}
    if not all(done(k) for k in steps):
        trend.create(wide, safe, broad, steps)

    # Keep field names stable for comparison with archived predictions.
    accepted = prefix + "O1Field"
    alternative = prefix + "P4Field"
    baseline = prefix + "Q2Field"
    for proposal, field in ((smooth, accepted), (coarse, alternative)):
        if not done(field):
            joincost.run(
                wide, safe, proposal, {field: grade["accept"]}, threshold=0.018
            )
    if not done(baseline):
        joincost.run(
            wide, accepted, alternative, {baseline: grade["join"]}, threshold=0.015
        )
    if config.get("relief"):
        import relief

        stage = prefix + "Adjusted"
        if not done(stage):
            relief.create(wide, baseline, {stage: config["relief"]})
        baseline = stage
    finish_grade(wide, baseline, prefix, config)
    print("ground policy", "seam-" + prefix, flush=True)


def finish_grade(wide, base, prefix, config):
    import grade_graph
    import shoulder

    def done(k):
        return (grade_graph.folderresult / k / "meta.json").is_file()

    if config.get("micro"):
        import relief

        previous = base
        base = prefix + "Fine"
        if not done(base):
            relief.create(wide, previous, {base: config["micro"]})
    shaped = prefix + "Above" if config.get("below") else prefix
    fixed = prefix + "Grade" if config.get("apron") else shaped
    if not done(fixed):
        shoulder.create(wide, base, {fixed: {"soft": 0.0}})
    if config.get("apron"):
        import apron

        if not done(shaped):
            apron.create(wide, fixed, {shaped: config["apron"]})
    if config.get("terrace"):
        import conduct
        import plateau_bridge

        if not config.get("below"):
            raise ValueError("terrace without follow-up treatment")
        proposed = prefix + "Lower"
        joint = prefix + "Ramp"
        if not done(proposed):
            plateau_bridge.create(
                wide, shaped, {proposed: config["terrace"]["anchors"]}
            )
        if not done(joint):
            conduct.create(wide, shaped, proposed, {joint: config["terrace"]["walk"]})
        shaped = joint
    if config.get("below"):
        import below

        if not done(prefix):
            below.create(wide, shaped, {prefix: config["below"]})
    if not done(prefix):
        raise RuntimeError("unfinished ground")


def mass(key, config):
    import deckseat
    import inset
    import remount
    import tier
    from hostmesh import location

    label = key + "base"
    top = key + "planes"
    sides = key + "sides"
    wall = key + "bearing"
    fit = key + "fit"
    if not (location / (top + ".json")).exists():
        tier.build(label, {top: config["roof"]})
    if not (location / (sides + ".json")).exists():
        inset.build(label, top, {sides: config["inset"]})
    if not (root / "model" / (wall + ".json")).exists():
        remount.build(label, wall, sides, config["supports"])
    if not (root / "model" / (fit + ".json")).exists():
        deckseat.seat(wall, fit)
    print("wall and support policy", fit, flush=True)


def run(key, config, actions):
    metadata(key, config)
    for a in actions:
        t = time.monotonic()
        {"prepare": prepare, "ground": ground, "mass": mass}[a](key, config)
        print("stage complete", key, a, round(time.monotonic() - t, 1), "s", flush=True)


if __name__ == "__main__":
    restrict()
    from field import fitting_tiles, order

    key = sys.argv[1]
    if not key.isalnum():
        raise ValueError(key)
    if fitting_tiles() == order:
        from freeze_study import verify

        config = verify(key, check_material=False)
    else:
        config = program()
    run(key, config, sys.argv[2:] or ["prepare", "ground", "mass"])
