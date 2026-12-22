"""Build a joint graph from uncut mapped ways, including eligible sub-25 cm links."""

import itertools
import math
from collections import Counter, defaultdict

import numpy as np
import shapely as sh
from field import home, ledger, order, save, tiles
from levels import sectors
from ownership import covering_cells
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components


def network(rows, step=0.65, tol=0.25):
    lines = [np.asarray(r["line"], dtype=float) for r in rows]
    if any(
        len(p) < 2
        or not np.isfinite(p).all()
        or (np.linalg.norm(np.diff(p, axis=0), axis=1) == 0).any()
        for p in lines
    ):
        raise ValueError("Invalid or zero-length map segment")
    ls = [sh.LineString(p) for p in lines]
    # Local vertex IDs, then snap only declared pairwise joints. Proximity cannot merge across networks.
    place = []
    links = []
    knots = {}
    basis = []
    junction = []

    def create(x):
        place.append(np.array(x))
        return len(place) - 1

    closed = [np.array_equal(line[0], line[-1]) for line in lines]
    ids = []
    for line, ring in zip(lines, closed, strict=True):
        row = [create(a) for a in (line[:-1] if ring else line)]
        if ring:
            row.append(row[0])
        ids.append(row)
    for k, line in enumerate(lines):
        for j, (a, b) in enumerate(itertools.pairwise(line)):
            knots[k, j] = [(0.0, ids[k][j]), (1.0, ids[k][j + 1])]
            basis.append((k, j, a, b))
    if len(rows) > 1:
        for i, line in enumerate(lines):
            # A closed trace has no terminals to extend. Other open traces
            # may still meet its interior or an explicitly shared vertex.
            if closed[i]:
                continue
            for end in [0, -1]:
                p = line[end]
                along = p - line[1 if end == 0 else -2]
                along /= np.linalg.norm(along)
                for j, b in enumerate(lines):
                    if i == j:
                        continue
                    xy = sh.Point(p)
                    gap = ls[j].distance(xy)
                    if gap > tol + 0.000003:
                        continue
                    d = ls[j].project(xy)
                    lens = np.linalg.norm(np.diff(b, axis=0), axis=1)
                    segment = min(np.searchsorted(lens.cumsum(), d), len(b) - 2)
                    h = (b[segment + 1] - b[segment]) / lens[segment]
                    if gap > 3.0e-6 and abs(along @ h) > 0.94:
                        e = min([0, -1], key=lambda z: np.linalg.norm(b[z] - p))
                        diff = b[e] - p
                        dd = np.linalg.norm(diff)
                        if (
                            dd > tol + 0.000003
                            or abs(along @ diff) < dd * 0.80 - 1e-6
                            or abs(h @ diff) < dd * 0.80 - 1e-6
                            or (along @ h) * (1 if e == 0 else -1) < 0.94
                        ):
                            continue
                        at = ids[j][e]
                    else:
                        t = np.clip((d - sum(lens[:segment])) / lens[segment], 0.0, 1.0)
                        values = knots[j, segment]
                        q, at = min(values, key=lambda z: abs(z[0] - t))
                        if abs(t - q) * lens[segment] > min(0.40, 0.45 * lens[segment]):
                            at = create(b[segment] + t * (b[segment + 1] - b[segment]))
                            values.append((t, at))
                            junction.append(at)
                    links.append((ids[i][end], at))
        # Explicit shared vertices can also connect the interiors of two ways.
        seen = {}
        for line, ix in zip(lines, ids):
            for pt, o in zip(line, ix):
                if tuple(pt) in seen:
                    links.append((o, seen[tuple(pt)]))
                seen[tuple(pt)] = o

    def merge(n, pairs):
        if not pairs:
            return np.arange(n)
        aa, bb = zip(*pairs)
        return connected_components(
            csr_matrix((np.ones(len(aa)), (aa, bb)), shape=(n, n)), directed=False
        )[1]

    # One joint may contain only one distinct position on each open trace.
    # Prefer the nearest ties. This preserves a short end that reaches the same
    # neighbor twice inside the positional tolerance.
    membership = [set() for a in place]
    for (line, idx), values in knots.items():
        for _, j in values:
            membership[j].add(line)
    parent = list(range(len(place)))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    for a, b in sorted(
        links, key=lambda ab: np.linalg.norm(place[ab[0]] - place[ab[1]])
    ):
        i, j = find(a), find(b)
        if i == j or membership[i] & membership[j]:
            continue
        parent[j] = i
        membership[i].update(membership[j])
    labels = np.unique([find(i) for i in range(len(place))], return_inverse=True)[1]
    grouped = defaultdict(list)
    for i, who in enumerate(labels):
        grouped[who].append(i)
    J = set(junction)
    anchors = []
    for i in range(len(grouped)):
        coords = [place[o] for o in grouped[i] if o in J] or [
            place[o] for o in grouped[i]
        ]
        anchors.append(np.mean(coords, 0))
    A = len(anchors)
    edges = []
    keys = []
    raw = []
    flags = []
    for k, j, a, b in basis:
        chain = sorted(knots[k, j])
        for (l, ii), (r, jj) in itertools.pairwise(chain):
            x, y = labels[ii], labels[jj]
            base = a + (b - a) * l
            stop = a + (b - a) * r
            P = anchors[x]
            Q = anchors[y]
            if x == y or np.linalg.norm(P - Q) < 1.0e-4:
                # Reject any joint that would erase the physical edge.
                raise ValueError(("collapse", k, j, l, r, x, y))
            n = math.ceil(
                max(np.linalg.norm(P - Q), np.linalg.norm(stop - base)) / step
            )
            index = x
            for a0 in range(n):
                at = y if a0 == n - 1 else len(anchors)
                if at != y:
                    anchors.append(P + (Q - P) * ((a0 + 1) / n))
                edges.append([index, at])
                keys.append(k)
                raw.append(
                    [
                        *(base + (stop - base) * (a0 / n)),
                        *(base + (stop - base) * ((a0 + 1) / n)),
                    ]
                )
                flags.append([int(index < A), int(at < A)])
                index = at
    return (
        np.array(anchors),
        np.array(edges),
        np.array(keys),
        np.array(raw),
        np.array(flags, bool),
    )


def assemble():
    w = ledger("walls")
    nw = ledger("networks")
    members = list(w)
    keys = list(nw)
    keyindex = {k: i for i, k in enumerate(members)}
    seen = []
    nodes = []
    edges = []
    raw = []
    tags = []
    nets = []
    flags = []
    length = 0
    failed = []
    for gi, (group, r) in enumerate(nw.items()):
        ks = r["keys"]
        try:
            v, e, k, b, flag = network([w[key] for key in ks])
            assert len(np.unique(k)) == len(ks)
            assert (
                connected_components(
                    csr_matrix((np.ones(len(e)), e.T), shape=(len(v),) * 2),
                    directed=False,
                )[0]
                == 1
            )
        except (AssertionError, ValueError) as exc:
            failed.append((group, repr(exc)))
            continue
        nodes.append(v)
        edges.append(e + length)
        length += len(v)
        tags.append(np.array([keyindex[t] for t in ks])[k])
        nets.append(np.full(len(e), gi))
        raw.append(b)
        flags.append(flag)
        seen += ks
    print("percent grouped", len(seen), len(w), "failures", len(failed), failed[:10])
    if failed:
        save(home / "graphs/errors.json", failed)
        raise ValueError("connectivity")
    assert sorted(seen) == sorted(w)
    v, e, raw, tags, nets, flags = map(
        np.concatenate, [nodes, edges, raw, tags, nets, flags]
    )
    pairs, angle, degree = sectors(v, e)
    lx = np.linalg.norm(raw[:, 2:] - raw[:, :2], axis=1)
    assert np.allclose(
        np.bincount(tags, lx), [r["length"] for r in w.values()], atol=1.0e-4
    )
    length = np.linalg.norm(v[e[:, 0]] - v[e[:, 1]], axis=1)
    delta = np.linalg.norm(raw.reshape(-1, 2) - v[e.ravel()], axis=1)
    # Exactly one survey tile per observation midpoint. The chosen tile's source halo extends beyond the tile seams.
    mid = raw[:, :2] * 0.5 + raw[:, 2:] * 0.5
    xy = np.array([tiles[t] for t in order])
    t = covering_cells(xy, mid)
    print(
        "nodes",
        len(v),
        "edges",
        len(e),
        "joints",
        len(pairs),
        "degree",
        Counter(degree),
        "fit end movement",
        np.percentile(delta, [0, 50, 90, 99, 100]),
        "length",
        length.sum(),
        lx.sum(),
    )
    print("station owner split by tile", np.bincount(t, minlength=len(order)))
    np.savez(
        home / "graphs/plan.npz",
        members=members,
        keys=keys,
        xy=v,
        edge=e.astype("i"),
        raw=raw,
        way=tags.astype("i"),
        network=nets.astype("i"),
        mapnode=flags,
        pairs=pairs,
        angle=angle,
        degree=degree,
        tile=t.astype("i"),
        length=lx,
    )


if __name__ == "__main__":
    assemble()
