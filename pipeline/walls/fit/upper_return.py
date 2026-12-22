"""Survey-only 1 m elevation ranks within stored raw strips. Full-area DSM available separately."""

import hashlib
import time

import numpy as np
from field import fitting_tiles, home, read

folder = home / "graphs/levels"


def quantiles(a):
    if a.shape[1] != 4:
        raise ValueError("survey shape")
    # The top 32 bits index the 1 m cell and the low bits order the signed centimetres.
    v = (a[:, 1] // 100 + 750) * 1500 + (a[:, 0] // 100 + 750)
    if len(v) and (v.min() < 0 or v.max() >= 2250000):
        raise ValueError("outside survey")
    data = v.astype("i8")
    data <<= 32
    data += a[:, 2].astype("i8") + 2147483648
    data.sort()
    bins = (data >> 32).astype("i")
    start = (
        np.r_[0, np.flatnonzero(np.diff(bins)) + 1] if len(bins) else np.empty(0, "i")
    )
    n = np.diff(np.r_[start, len(bins)]).astype("i")
    pick = start[:, None] + ((n[:, None] - 1) * np.array([1, 2, 3])[None, :] // 4)
    q = ((data[pick] & 4294967295) - 2147483648).astype("i")
    return bins[start], n, q


def produce(t):
    folder.mkdir(exist_ok=True)
    out = folder / (t + ".npz")
    if out.is_file():
        return
    t0 = time.time()
    dat = home / "observations" / t
    meta = read(dat / "verified.json")
    file = dat / "points.npz"
    with file.open("rb") as fd:
        if hashlib.file_digest(fd, "sha256").hexdigest() != meta["sha256"]:
            raise ValueError("survey cache hash")
    obs = np.load(file)
    idx, n, q = quantiles(obs["points"])
    lo, hi = obs["mincm"].ravel()[idx], obs["maxcm"].ravel()[idx]
    if not np.array_equal(idx, np.flatnonzero(obs["keep"] & (obs["maxcm"] > -1000000))):
        raise ValueError(("rank support disagreement", t))
    if np.any(q[:, 0] < lo) or np.any(q[:, -1] > hi) or n.sum() != meta["points"]:
        raise ValueError(("rank values", t))
    np.savez_compressed(out, index=idx, count=n, height=q, digest=meta["sha256"])
    print(
        "upper ranks",
        t,
        len(n),
        "n>=4",
        sum(n >= 4),
        round(time.time() - t0, 1),
        flush=True,
    )


def upper(t, peak, arm="peak", floor=4):
    if arm == "peak":
        return peak
    a = np.load(folder / (t + ".npz"))
    if str(a["digest"]) != read(home / "observations" / t / "verified.json")["sha256"]:
        raise ValueError(("rank material", t))
    used = a["count"] >= floor
    ids = a["index"][used]
    h = a["height"][used] * 0.01 + 30.0
    z = peak.copy()
    p = peak.ravel()[ids]
    if arm in ("q25", "q50", "q75"):
        v = h[:, ["q25", "q50", "q75"].index(arm)]
    elif arm == "mix":
        v = np.where(
            (h[:, 2] - h[:, 0] < 0.38) | (p - h[:, 1] > 0.64), h[:, 1], h[:, 2]
        )
    else:
        raise ValueError(arm)
    z.ravel()[ids] = v
    return z


if __name__ == "__main__":
    for t in fitting_tiles():
        produce(t)
