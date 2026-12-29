"""Fit a surveyed place in the ordinary builder's private working directory.

The map policy fixes wall heights from the map and the ground at both sides
of the wall. The terrain fit still uses survey returns. There is no development split or reference
geometry in a normal build.
"""

import hashlib
import json
import sys
import zipfile
from pathlib import Path

# This command runs in isolated mode. Import the installed solver only from
# the checkout, never from a place, its inputs or a prior build.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import solve
import fit_cache
from transfer.observe import plan, planned, prepare, source_info


def fit(place: Path, work: Path, cache: Path, code: str):
    if solve.REPO in work.parents or place.parent in work.parents:
        raise ValueError("Use a separate private scratch directory")
    source, fitted = work / "observations", work / "fitted"
    identity = source_info("identity", place)
    key = fit_cache.solve_key(identity, planned(source), code)
    reused = fit_cache.restore(cache, key, place, fitted)
    if not reused:
        if not prepare(place, source, groups=None, development=None):
            return {"survey": {"ways": 0, "structures": 0}}
        solve.stage(source, fitted, train_count=None, height_policy="map")
        for action in ("prepare", "freeze", "fit", "verify"):
            solve.run(fitted, action)
    whole = fitted / "whole"

    def read(name):
        return json.loads((whole / name).read_bytes())

    run = read("protocol/run.json")
    if run["transfer"] != identity or not run.get("build") or run["height_policy"] != "map":
        raise ValueError("Wrong survey or policy for the wall fit")
    walls = read("ledger/walls.json")
    survey = {
        "ways": len({v.get("source", k) for k, v in walls.items()}),
        "structures": len(read("ledger/networks.json")),
        "source": run["transfer"],
        "observed_nodes": run["observedNodes"],
    }
    if not reused:
        fit_cache.save(work / "solution.zip", key, fitted, source / "field/node-hashes.json")
    with zipfile.ZipFile(cache if reused else work / "solution.zip") as archive:
        nodes = archive.read(fit_cache.NODES)
        if hashlib.sha256(nodes).hexdigest() != survey["observed_nodes"]:
            raise ValueError("Wall ledger changed during fit")
        (work / "nodes.json").write_bytes(nodes)
    return {"survey": survey, "key": key, "reused": reused}


if __name__ == "__main__":
    if sys.argv[1] == "--toolchain":
        print(json.dumps(fit_cache.toolchain(sys.stdin.read())))
        sys.exit()
    if sys.argv[1] == "--plan":
        # Prepare the map in the private working directory. Print the fit's key alone.
        place, work = (Path(p).resolve() for p in sys.argv[2:4])
        found = json.loads((work / "unmapped.json").read_bytes())
        corrected = json.loads((work / "survey-corrected.json").read_bytes())["grids"]
        files = plan(place, work / "observations", found, corrected, *sys.argv[5:])
        print(fit_cache.solve_key(source_info("identity", place), files, sys.argv[4]))
        sys.exit()
    place, work, cache = map(Path, sys.argv[1:4])
    summary = fit(place.resolve(), work.resolve(), cache, sys.argv[4])
    with (work / "fit.json").open("x") as f:
        json.dump(summary, f, allow_nan=False)
