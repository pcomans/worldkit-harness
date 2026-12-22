"""Record the final selection once, separately from any measurement of the test geography."""

import ast
import datetime as dt
import hashlib
import json
import platform
import shutil
import sys
from pathlib import Path

base = Path(__file__).resolve().parent
where = base / "protocol/freeze.json"


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def hashes(folder, items):
    return {k: digest(folder / k) for k in sorted(set(items))}


def validate(folder, entries):
    check = hashes(folder, entries)
    for k, v in entries.items():
        if check[k] != v:
            raise ValueError("changed release file " + k)


def dependencies(folder, *names):
    remaining = set(names)
    all_files = set()
    while remaining:
        name = remaining.pop()
        file = name + ".py"
        if file in all_files or not (folder / file).is_file():
            continue
        all_files.add(file)
        for e in ast.walk(ast.parse((folder / file).read_bytes())):
            if isinstance(e, ast.Import):
                remaining.update(w.name.split(".")[0] for w in e.names)
            if isinstance(e, ast.ImportFrom) and e.module:
                remaining.add(e.module.split(".")[0])
    return all_files


def source():
    files = dependencies(
        base, "pure_fit", "freeze_study", "graph", "mapbase", "context_scene"
    )
    files.update({"class.mjs", *(p.name for p in base.glob("*.cpp"))})
    # Native evaluation and fit libraries are recorded at the same time.
    files.update(p.name for p in base.glob("*.so"))
    return hashes(base, files)


def materials(test_bytes=False):
    from field import fitting_tiles, order, read, train

    if fitting_tiles() != train:
        raise RuntimeError("must record before opening the rest of the study")
    root = base.parent
    pack = [
        "order",
        "whole/graphs/plan.npz",
        "whole/graphs/context.json",
        "whole/graphs/survey.npz",
        "whole/graphs/control_input.npz",
        "whole/model/control.npz",
        "whole/geometry/control.npz",
        "whole/graphs/class.out.json",
        "whole/protocol/run.json",
        "scale.json",
    ]
    pack.extend(
        "whole/ledger/" + n + ".json"
        for n in ("walls", "networks", "tilexy", "regions")
    )
    for t in order:
        pack.extend(
            [
                t + "/place/terrain.tif",
                t + "/r6/features.json",
                t + "/r6/spans.json",
                "whole/observations/" + t + "/verified.json",
            ]
        )
        raw = "whole/graphs/raw-" + t + ".npz"
        if (root / raw).exists():
            pack.append(raw)
        pack.append("whole/observations/" + t + "/points.npz")
        if test_bytes:
            f = base / "observations" / t / "points.npz"
            a = read(f.parent / "verified.json")
            if a["tile"] != t or a["sha256"] != digest(f):
                raise ValueError("unverified cloud " + t)
    for folder in ["base", "objects", "skin"]:
        for p in (base / "geometry" / folder).glob("*"):
            if p.is_file():
                pack.append(str(p.relative_to(root)))
    for folder in ["ridges", "levels"]:
        for p in (base / "graphs" / folder).glob("*.npz"):
            pack.append(str(p.relative_to(root)))
    return hashes(root, pack)


def snapshot(name, content):
    # Keep source copies only. No archives, generated map, images or observed data in the code bundle.
    folder = base / "versions" / name
    folder.mkdir(exist_ok=False, parents=True)
    for p in sorted(base.glob("*")):
        if p.is_file() and p.suffix in (".py", ".cpp", ".mjs", ".so", ".sh"):
            shutil.copy2(p, folder / p.name)
    (folder / "files.json").write_text(
        json.dumps(content, indent=1, sort_keys=True) + "\n"
    )
    validate(folder, content["solver"])


def verify(key, check_material=True):
    if not where.is_file():
        raise RuntimeError("policy not selected")
    doc = json.loads(where.read_text())
    if doc["key"] != key or not key.isalnum():
        raise ValueError("not the selected release")
    validate(base, doc["solver"])
    prior = base / "protocol/manifest.json"
    if digest(prior) != doc["materials"]:
        raise ValueError("changed input manifest")
    if check_material:
        validate(base.parent, json.loads(prior.read_text())["hashes"])
    if source() != doc["solver"]:
        raise ValueError("source inventory changed")
    from pure_fit import program

    if doc["config"] != program():
        raise ValueError("selection does not match checked source")
    return doc["config"]


def predictions(key):
    # Include intermediates too. Otherwise a changed or additional seam or
    # cached host can silently change an evaluated surface.
    files = ["protocol/freeze.json", "protocol/manifest.json"]
    files.extend(
        str(p.relative_to(base))
        for folder in ("model", "geometry", "graphs")
        for p in (base / folder).rglob("*")
        if p.is_file()
    )
    for rel in (
        "model/control.npz",
        "geometry/control.npz",
        f"geometry/{key}fit.npz",
        f"model/{key}fit.npz",
        f"geometry/supports/{key}fit.npz",
        f"geometry/corrections/patch{key}/meta.json",
    ):
        if rel not in files:
            raise ValueError(f"Missing prediction {rel}")
    return hashes(base, files)


def seal(key):
    record = {"key": key, "hashes": predictions(key)}
    with (base / "protocol/predictions.json").open("x") as f:
        json.dump(record, f, indent=1, sort_keys=True)
        f.write("\n")


def check_predictions(key):
    path = base / "protocol/predictions.json"
    if not path.is_file():
        raise ValueError("Missing sealed predictions. Finish the fit first.")
    saved = json.loads(path.read_text())
    if saved["key"] != key:
        raise ValueError("Wrong prediction key")
    expected = saved["hashes"]
    actual = predictions(key)
    for name in sorted(set(actual) | set(expected)):
        if expected.get(name) != actual.get(name):
            raise ValueError(f"Changed prediction file {name}")


def record(key):
    import numpy
    import scipy
    import shapely
    from field import ledger, order, read, test, train
    from pure_fit import program

    if where.exists() or not key.isalnum():
        raise ValueError("release already frozen or invalid")
    if (base / "geometry" / ("policy-" + key + ".json")).exists() or (
        base / "model" / (key + "base.npz")
    ).exists():
        raise RuntimeError("fresh label required")
    lib = source()
    unexpected = {
        "reference.py",
        "face_reference.py",
        "native.py",
        "exposed.py",
        "planes.py",
        "occ.py",
        "hostcache.py",
        "test_scene.py",
        "contacts.py",
        "book.py",
        "ground_limits.py",
        "collision_cache.py",
        "identity.py",
        "attachment.py",
        "edge_audit.py",
        "accounting.py",
    }
    if unexpected & set(lib):
        raise ValueError(("evaluation dependency", unexpected & set(lib)))
    prior = base / "protocol/manifest.json"
    if not prior.is_file():
        raise ValueError("verify materials first")
    material = read(prior)
    validate(base.parent, material["hashes"])
    if sorted(train + test) != sorted(order):
        raise ValueError("study split changed")
    rules = hashes(
        base, [str(p.relative_to(base)) for p in (base / "protocol").glob("*.md")]
    )
    commit = dt.datetime.now(dt.UTC).isoformat()
    details = {
        "key": key,
        "config": program(),
        "frozen": commit,
        "surveyTest": test,
        "surveyDevelopment": train,
        "materials": digest(prior),
        "solver": lib,
        "protocol": rules,
        "ways": len(ledger("walls")),
        "networks": len(ledger("networks")),
        "versions": {
            "python": platform.python_version(),
            "numpy": numpy.__version__,
            "scipy": scipy.__version__,
            "shapely": shapely.__version__,
        },
    }
    snapshot("locked-" + key, details)
    with where.open("x") as stream:
        json.dump(details, stream, sort_keys=True, indent=1)
        stream.write("\n")
    verify(key)
    print(
        "frozen",
        commit,
        "key",
        key,
        "source files",
        len(lib),
        "sha256",
        digest(where),
        flush=True,
    )


if __name__ == "__main__":
    if sys.argv[1] == "inputs":
        index = materials(True)
        when = dt.datetime.now(dt.UTC).isoformat()
        with (base / "protocol/manifest.json").open("x") as f:
            json.dump({"verified": when, "hashes": index}, f, sort_keys=True, indent=1)
        print(
            len(index),
            "fingerprinted material files including verified clouds",
            when,
            flush=True,
        )
    elif sys.argv[1] == "check":
        print(sorted(source()))
    elif sys.argv[1] == "freeze":
        record(sys.argv[2])
    elif sys.argv[1] in ("policy", "seal", "verify"):
        key = sys.argv[2]
        verify(key)
        if sys.argv[1] == "seal":
            seal(key)
        if sys.argv[1] == "verify":
            check_predictions(key)
        print("verified", sys.argv[1], key, flush=True)
    else:
        raise SystemExit(
            "inputs, check, freeze NAME, policy NAME, seal NAME or verify NAME"
        )
