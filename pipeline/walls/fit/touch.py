"""Query the local terrain and structural support from the simulated reconstruction alone."""

import ctypes as ct

import numpy as np
from blocks import P
from field import I, home

lib = ct.CDLL(str(home / "contacts_core.so"))
lib.query_contact.argtypes = [P, I, P, I, P, I, P]
lib.query_contact.restype = I


def sample_columns(terrain, objects, p, base):
    a = np.ascontiguousarray(terrain, "d").reshape(-1, 3, 3)
    b = np.ascontiguousarray(objects, "d").reshape(-1, 3, 4)
    pts = np.ascontiguousarray(np.c_[p, base], "d")
    out = np.full((len(pts), 3), np.nan)
    if lib.query_contact(
        a.ctypes.data,
        len(a),
        b.ctypes.data,
        len(b),
        pts.ctypes.data,
        len(pts),
        out.ctypes.data,
    ):
        raise ValueError("contact query spans more than a block")
    return out


def exposure(z, base, top):
    return {
        "gap": np.maximum(0.0, base - z[..., 1]),
        "visible": np.clip(top - np.maximum(base, z[..., 2]), 0.0, top - base),
    }
