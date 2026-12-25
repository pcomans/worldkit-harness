"""One data archive per survey and solver fingerprint. Never load code from it."""

import ctypes
import ctypes.util
import hashlib
import json
import os
import shutil
import stat
import subprocess
import sys
import zipfile
from importlib.metadata import version
from pathlib import Path

import solve
from transfer.observe import check_datum, node_hash, read, verify_manifest

# The first 64 bytes hold the SHA-256 of the key and the complete ZIP.
# Every reader keeps its own open descriptor across concurrent replacements.
DIGEST_SIZE = 64
NODES = "node-hashes.json"


def toolchain(requirements=None):
    # The harness hashes its installed sources, kernels and node dependencies.
    # Include the compiler, conversion tools and actual Python packages too.
    packages = ((solve.HERE / "requirements.txt").read_text() if requirements is None else requirements).splitlines()
    return [
        sys.version,
        {p: version(p.split("==")[0]) for p in packages if p},
        subprocess.check_output(["osmium", "--version"], text=True),
        subprocess.check_output([os.environ.get("CXX", "g++"), "--version"], text=True),
        ctypes.CDLL(ctypes.util.find_library("zstd") or "libzstd.so").ZSTD_versionNumber(),
    ]


def solve_key(identity, plan, code):
    # The survey, what the fit takes from the map (observe.plan), and the
    # fitter's own code. What prepares the map is not in it, only its result.
    raw = json.dumps([identity, plan, code, toolchain()], sort_keys=True, allow_nan=False)
    return hashlib.sha256(raw.encode()).hexdigest()


def same_points(place, observed):
    # The manifest can record only sizes. Reread the bytes of exactly the
    # nodes consumed, even when the file timestamps and byte counts match.
    sources = read(place.parent / "sources.json")
    check_datum(sources)
    record = sources["point_cloud"]
    folder = place.parent / record["folder"]
    manifest = read(folder / "nodes.json")
    verify_manifest(manifest, record)
    rows = {r["key"]: r for r in manifest["nodes"]}
    for key, expected in observed.items():
        file = folder / "ept-data" / (key + ".laz")
        if node_hash(file, rows[key]) != expected:
            print("Survey node changed, refitting:", file)
            return False
    return True


def data_file(name):
    rel = Path(name)
    return (
        not rel.is_absolute()
        and ".." not in rel.parts
        and rel.as_posix() == name
        and (name == "order" or rel.suffix in {".json", ".tif", ".npz", ".npy", ".zst"})
    )


def checksum(file):
    file.seek(DIGEST_SIZE)
    return hashlib.file_digest(file, "sha256").hexdigest().encode()


def save(target, key, fitted, nodes):
    # Stage only. The builder rechecks the installed solver before publishing.
    with target.open("x+b") as file:
        os.fchmod(file.fileno(), 0o600)
        file.write(b"0" * DIGEST_SIZE + key.encode())
        with zipfile.ZipFile(file, "w", zipfile.ZIP_DEFLATED, compresslevel=1) as archive:
            archive.write(nodes, NODES)
            for path in sorted(fitted.rglob("*")):
                rel = path.relative_to(fitted)
                if not path.is_file() or rel.parts[:2] == ("whole", "versions"):
                    continue
                if rel.parent == Path("whole") and rel.suffix in {".so", ".py", ".cpp", ".mjs"}:
                    continue
                name = rel.as_posix()
                if path.is_symlink() or not data_file(name):
                    raise ValueError(f"Unexpected fitted output {rel}")
                compression = zipfile.ZIP_STORED if path.suffix == ".zst" else None
                archive.write(path, name, compress_type=compression)
        digest = checksum(file)
        file.seek(0)
        file.write(digest)


def restore(cache, key, place, fitted):
    try:
        if not stat.S_ISREG(cache.lstat().st_mode):
            raise ValueError(f"Expected a regular file at {cache}")
        file = cache.open("rb")
    except FileNotFoundError:
        return False
    with file:
        if file.read(DIGEST_SIZE) != checksum(file):
            raise ValueError(f"Corrupt wall solution. Remove {cache} and rebuild.")
        file.seek(DIGEST_SIZE)
        if file.read(DIGEST_SIZE) != key.encode():
            return False
        with zipfile.ZipFile(file) as archive:
            nodes = archive.read(NODES)
            run = json.loads(archive.read("whole/protocol/run.json"))
            if hashlib.sha256(nodes).hexdigest() != run["observedNodes"]:
                raise ValueError(f"Wrong survey node ledger in {cache}")
            if not same_points(place, json.loads(nodes)):
                return False
            for name in archive.namelist():
                if name == NODES:
                    continue
                if not data_file(name):
                    raise ValueError(f"Unexpected entry {name} in {cache}")
                path = fitted / name
                path.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(name) as source, path.open("xb") as dest:
                    shutil.copyfileobj(source, dest)
    solve.install(fitted / "whole")
    solve.run(fitted, "verify")
    return True
