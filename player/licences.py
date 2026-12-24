"""Prints the licence of every library built into the Mac app, from the sources Cargo built it from."""
import json
import re
import subprocess
from pathlib import Path

TARGET = "aarch64-apple-darwin"
meta = json.loads(
    subprocess.run(
        ["cargo", "metadata", "--locked", "--format-version", "1", "--filter-platform", TARGET],
        check=True,
        capture_output=True,
    ).stdout
)
nodes = {n["id"]: n for n in meta["resolve"]["nodes"]}
used, left = set(), [meta["resolve"]["root"]]
while left:
    at = left.pop()
    if at in used:
        continue
    used.add(at)
    left += [d["pkg"] for d in nodes[at]["deps"] if any(k["kind"] is None for k in d["dep_kinds"])]
used.remove(meta["resolve"]["root"])


def files(p):
    here = Path(p["manifest_path"]).parent
    return sorted(f for f in here.iterdir() if f.is_file() and f.name.upper().startswith(("LICEN", "COPYING", "NOTICE")))


def read(f):
    return f.read_text(errors="replace").strip()


# What each licence says, by its first words, for the libraries whose authors left the text out.
SAYS = {"MIT-0": "MIT No Attribution", "MIT": "Permission is hereby granted, free of charge",
        "BSD-3-Clause": "Redistribution and use in source and binary forms", "Apache-2.0": "Apache License"}


def usual(licence):
    """The text of one of the licences named, from a library here that has it, without its copyright line."""
    for name, words in SAYS.items():
        if name not in re.split(r" OR | AND |/|[()]", licence):
            continue
        for q in meta["packages"]:
            if q["license"] == name:
                for text in map(read, files(q)):
                    if words in text:
                        return text if name == "Apache-2.0" else text[text.index(words):]
    raise SystemExit(f"no library here has the text of {licence}")


names, texts = [], {}
for p in sorted((p for p in meta["packages"] if p["id"] in used), key=lambda p: p["name"]):
    name = f"{p['name']} {p['version']}"
    if not p["license"] and not files(p):
        raise SystemExit(f"{name} names no licence")
    names.append(" · ".join([name, p["license"] or "its own licence", *p["authors"], p["repository"] or ""]))
    for text in map(read, files(p)) if files(p) else [usual(p["license"])]:
        texts.setdefault(text, []).append(name)
print("\n".join(names))
for text, users in texts.items():
    print("=" * 80, ", ".join(users), "-" * 80, text, sep="\n")
