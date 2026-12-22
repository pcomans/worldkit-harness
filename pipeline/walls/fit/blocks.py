"""Shared deterministic geography and run cache. No reference is used here."""

import ctypes as C
import ctypes.util
import os
import shutil

import numpy as np
from field import I, home, origin

z = C.CDLL(ctypes.util.find_library("zstd") or "libzstd.so")
P = C.c_void_p
N = C.c_size_t
for name, args, ret in [
    ("ZSTD_compressBound", [N], N),
    ("ZSTD_compress", [P, N, P, N, I], N),
    ("ZSTD_decompress", [P, N, P, N], N),
    ("ZSTD_getFrameContentSize", [P, N], C.c_ulonglong),
    ("ZSTD_isError", [N], I),
]:
    f = getattr(z, name)
    f.argtypes = args
    f.restype = ret


def compress(p, a):
    data = np.ascontiguousarray(a)
    b = np.empty(z.ZSTD_compressBound(data.nbytes), dtype="u1")
    n = z.ZSTD_compress(b.ctypes.data, len(b), data.ctypes.data, data.nbytes, 2)
    if z.ZSTD_isError(n):
        raise OSError("compression")
    tmp = p.with_suffix(".partial")
    b[:n].tofile(tmp)
    os.replace(tmp, p)
    return n


def unpack(p, dtype="u4"):
    b = np.fromfile(p, "u1")
    n = z.ZSTD_getFrameContentSize(b.ctypes.data, len(b))
    if not 0 < n <= 2**31:
        raise OSError(("frame", str(p), n))
    a = np.empty(n, "u1")
    if z.ZSTD_decompress(a.ctypes.data, n, b.ctypes.data, len(b)) != n:
        raise OSError("corrupt")
    return a.view(dtype)


def space():
    return shutil.disk_usage(home).free / 2**30


def blocks(tile, width=200):
    assert 1200 % width == 0
    for y in range(0, 1200, width):
        for x in range(0, 1200, width):
            lo = origin(tile) - 600 + [x, y]
            hi = lo + width
            yield tile + "_" + str(y // width) + "_" + str(x // width), lo, hi


def spec(lo, hi, pitch):
    # Run stream goes south, matching the established collision raster.
    o = np.array([lo[0], -hi[1], -500.0])
    n = np.rint([*(hi - lo) / pitch, 3000 / pitch]).astype("i")
    return o, n
