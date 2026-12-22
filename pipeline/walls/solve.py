"""Build, run and verify the shared connected-wall fitter on a map and survey."""

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(HERE))
from fit.pure_fit import height_policies

# Names used by the ctypes wrappers. Build the selected implementation once,
# outside the checkout. Only the threaded kernels link the OpenMP runtime.
KERNELS = {
    "contacts": "contacts_core",
    "distance": "distance",
    "joincost": "outercost2",
    "patchgrow": "growcore",
    "propagate": "graphfit",
    "relief": "reliefgrade",
    "ridge": "crestfit",
    "skin": "localfit",
    "swaths": "cross_sections",
    "trend": "l1grade",
    "groupscore": "groupscore",
}
OPENMP = {"propagate", "ridge", "skin"}


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def verify_files(folder, hashes):
    for rel, expected in hashes.items():
        if digest(folder / rel) != expected:
            raise ValueError(f"Changed file {rel}")


def read_order(source, train_count):
    order = (source / "order").read_text().split()
    for tile in order:
        if tile == "whole" or not re.fullmatch(r"[a-zA-Z0-9_+-]+", tile):
            raise ValueError(f"Invalid tile name {tile!r}")
    if len(order) != len(set(order)):
        raise ValueError("Repeated tile in order")
    if not order:
        raise ValueError("Empty tile order")
    if train_count is None:
        # Building a real place has no held-out evaluation geography.
        return order, []
    if not 0 < train_count < len(order):
        raise ValueError("Both development and reserved tiles are required")
    return order[:train_count], order[train_count:]


def check_extents(walls, centers):
    """A split depends on actual length in each core, including a boundary run."""
    import numpy as np
    import shapely as sh

    names = list(centers)
    xy = np.asarray(list(centers.values()), float)
    if xy.shape != (len(centers), 2) or not np.isfinite(xy).all():
        raise ValueError("Invalid core centers")
    cores = sh.box(*(xy - 600.0).T, *(xy + 600.0).T)
    tree = sh.STRtree(cores)
    i, j = tree.query(cores, predicate="intersects")
    take = i < j
    if np.any(sh.area(sh.intersection(cores[i[take]], cores[j[take]])) > 0):
        raise ValueError("Core interiors overlap")
    keys = list(walls)
    lines = np.array([sh.LineString(w["line"]) for w in walls.values()], dtype=object)
    if not sh.is_valid(lines).all() or (sh.length(lines) <= 0).any():
        raise ValueError("Invalid wall geometry")
    i, j = tree.query(lines, predicate="intersects")
    measured = sh.length(sh.intersection(lines[i], cores[j]))
    actual = [set() for k in keys]
    for m, t, distance in zip(i, j, measured, strict=True):
        if distance > 1.0e-7:
            actual[m].add(names[t])
    outside = sh.length(sh.difference(lines, sh.union_all(cores)))
    for row, key in enumerate(keys):
        if outside[row] > 1.0e-7:
            raise ValueError(f"Wall {key} outside the measured cores")
        if actual[row] != set(walls[key]["footprint"]):
            raise ValueError(f"Incorrect geographic footprint for {key}")


def check_groups(walls, networks, development, reserved, centers, *, building=False):
    """A cross-boundary structure belongs to neither single-split cohort."""
    seen = set()
    dev, test = set(development), set(reserved)
    if dev & test or set(centers) != (dev | test):
        raise ValueError("Inconsistent geographic split and tile centers")
    check_extents(walls, centers)
    for group, row in networks.items():
        keys = row["keys"]
        if (
            not keys
            or len(set(keys)) != len(keys)
            or seen.intersection(keys)
            or any(k not in walls for k in keys)
        ):
            raise ValueError(f"Invalid members in {group}")
        if any(type(walls[k].get("seen")) is not bool for k in keys) or row.get(
            "seen"
        ) is not any(walls[k]["seen"] for k in keys):
            raise ValueError(f"Inconsistent previous exposure for {group}")
        seen.update(keys)
        footprint = {t for k in keys for t in walls[k]["footprint"]}
        if (
            not footprint
            or footprint != set(row["regions"])
            or not footprint.issubset(dev | test)
            or row["region"] not in footprint
        ):
            raise ValueError(f"Inconsistent footprint for {group}")
        split = (
            "train" if footprint <= dev else "test" if footprint <= test else "border"
        )
        if building:
            split = "build"
        if row["split"] != split:
            raise ValueError(f"Wrong split for {group}, expected {split}")
        for k in keys:
            w = walls[k]
            if (
                w["network"] != group
                or w["region"] not in w["footprint"]
                or w["split"] != split
            ):
                raise ValueError(f"Wrong group or split for {k} in {group}")
    if seen != set(walls):
        raise ValueError("Unassigned wall in ledger")


def inputs(tiles):
    """A positive list. Do not copy a source tree, caches or prior predictions."""
    paths = ["order", "whole/graphs/context.json"]
    paths.extend(
        "whole/ledger/" + x + ".json"
        for x in ("walls", "networks", "tilexy", "regions")
    )
    for tile in tiles:
        paths.extend(
            f"{tile}/{p}"
            for p in ("place/terrain.tif", "r6/features.json", "r6/spans.json")
        )
        paths.extend(
            f"whole/observations/{tile}/{p}" for p in ("verified.json", "points.npz")
        )
    return paths


def check_cloud(root, tile):
    folder = root / "whole/observations" / tile
    info = json.loads((folder / "verified.json").read_text())
    if info["tile"] != tile or digest(folder / "points.npz") != info["sha256"]:
        raise ValueError(f"Unverified cloud for {tile}")


def conversion(source, dest, train_count, names):
    """Bind a real-survey fit to the exact converted observation set."""
    path = source / "field/conversion.json"
    if not path.exists():
        return None
    info = json.loads(path.read_text())
    if info.get("development") != train_count or set(info.get("hashes", {})) != set(
        names
    ):
        raise ValueError(
            "Conversion inventory or split changed. Repeat survey conversion."
        )
    verify_files(dest, info["hashes"])
    nodes = source / "field/node-hashes.json"
    if not nodes.is_file() or digest(nodes) != info.get("observedNodes"):
        raise ValueError("Changed or missing survey node-hashes.json")
    record = info.get("identity", {})
    if not record.get("origin") or not all(
        re.fullmatch(r"[a-f0-9]{64}", record.get(k, "")) for k in ("place", "source")
    ):
        raise ValueError("Missing conversion identity")
    return {"transfer": record, "observedNodes": info["observedNodes"]}


def compile_library(source, target):
    args = [os.environ.get("CXX", "g++"), "-std=c++20", "-O3", "-fPIC", "-shared"]
    if source.stem in OPENMP:
        args.append("-fopenmp")
    # A Mach-O install name otherwise embeds the per-build temporary path.
    if sys.platform == "darwin":
        args.append("-Wl,-install_name,@rpath/" + target.name)
    subprocess.run([*args, source.name, "-o", target.name], cwd=source.parent, check=True)


def install(folder):
    for source in sorted((HERE / "fit").iterdir()):
        if source.suffix in (".py", ".mjs"):
            shutil.copyfile(source, folder / source.name)
    for stem, library in KERNELS.items():
        source = HERE / "kernels" / (stem + ".cpp")
        shutil.copyfile(source, folder / source.name)
        compile_library(folder / source.name, folder / (library + ".so"))


def stage(
    source, dest, train_count, scale=None, height_policy="support", *, fine_trend=False
):
    if height_policy not in height_policies():
        raise ValueError(f"Unknown wall height policy {height_policy!r}")
    source, dest = source.resolve(), dest.resolve()
    if dest == source or source in dest.parents or REPO in dest.parents:
        raise ValueError("Use a new scratch directory outside the bundle and checkout")
    if dest.exists():
        raise FileExistsError(dest)
    building = train_count is None
    if building and not (source / "field/conversion.json").is_file():
        raise ValueError("A regular build requires a converted survey")
    dev, reserved = read_order(source, train_count)
    tiles = dev + reserved
    files = {p: source / p for p in inputs(tiles)}
    files["scale.json"] = scale if scale is not None else source / "scale.json"
    for file in files.values():
        if not file.is_file():
            raise FileNotFoundError(file)
    dest.mkdir(parents=True)
    for name, file in files.items():
        path = dest / name
        path.parent.mkdir(parents=True, exist_ok=True)
        # A hard link could alter the original experiment.
        shutil.copyfile(file, path)
    for tile in tiles:
        check_cloud(dest, tile)
    whole = dest / "whole"
    centers = json.loads((whole / "ledger/tilexy.json").read_text())
    check_groups(
        json.loads((whole / "ledger/walls.json").read_text()),
        json.loads((whole / "ledger/networks.json").read_text()),
        dev,
        reserved,
        centers,
        building=building,
    )
    for folder in (
        "protocol",
        "geometry/base",
        "geometry/objects",
        "model",
        "versions",
    ):
        (whole / folder).mkdir(parents=True)
    run = {"development": dev, "reserved": reserved, "height_policy": height_policy}
    if building:
        run["build"] = True
    if fine_trend:
        run["fine_trend"] = True
    identity = conversion(source, dest, train_count, files)
    if building and not identity:
        raise ValueError("Missing survey binding for a regular build")
    if identity is not None:
        run.update(identity)
    install(whole)
    (whole / "protocol/run.json").write_text(json.dumps(run, indent=2) + "\n")


def claim_fit(whole, key):
    """Cached stages are private to one uninterrupted invocation."""
    protocol = whole / "protocol"
    known = json.loads((protocol / "manifest.json").read_text())["hashes"]
    for folder in ("graphs", "model", "geometry"):
        for file in (whole / folder).rglob("*"):
            rel = file.relative_to(whole.parent).as_posix()
            # The classifier's transient request is consumed only by prepare.
            if rel == "whole/graphs/class.input.json":
                continue
            if file.is_symlink() or (file.is_file() and rel not in known):
                raise ValueError(f"Unexpected fit product {rel}. Use a fresh study.")
    try:
        with (protocol / "started.json").open("x") as file:
            json.dump({"key": key}, file)
    except FileExistsError as e:
        raise FileExistsError(
            "Fit already running or interrupted. Use a fresh study."
        ) from e


def run(folder, action, key="final"):
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9]*", key):
        raise ValueError(f"Bad experiment key {key!r}")
    folder = folder.resolve()
    whole = folder / "whole"
    if not (whole / "protocol/run.json").is_file():
        raise ValueError(f"No staged study at {folder}")
    env = dict(
        os.environ,
        R=str(REPO),
        OPENBLAS_NUM_THREADS="1",
        OMP_NUM_THREADS="3",
        MKL_NUM_THREADS="1",
    )
    for k in ("PYTHONPATH", "PYTHONOPTIMIZE", "PYTHONSAFEPATH", "UNLOCK_STUDY"):
        env.pop(k, None)

    def execute(module, *args):
        print("Running", module, *args, flush=True)
        subprocess.run(
            [sys.executable, "-Bu", whole / (module + ".py"), *args],
            cwd=folder,
            env=env,
            check=True,
        )

    if action == "prepare":
        for module in ("graph", "mapbase", "surface", "context_scene"):
            execute(module)
        execute("solids", "control")
        execute("freeze_study", "inputs")
    elif action == "freeze":
        execute("freeze_study", "freeze", key)
    elif action == "fit":
        env["UNLOCK_STUDY"] = "yes"
        if (whole / "protocol/predictions.json").exists():
            raise FileExistsError("Predictions already sealed. Use a fresh study.")
        claim_fit(whole, key)
        execute("freeze_study", "policy", key)
        execute("pure_fit", key)
        execute("freeze_study", "seal", key)
    elif action == "verify":
        execute("freeze_study", "verify", key)
    else:
        raise ValueError(action)
