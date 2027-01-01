"""[Street study] The world grid's tiles (docs/TILES3D_FORMAT.md, The grid), as pipeline/lib/quad-grid.mjs has them."""

BAND, WIDENS = 7, (43, 54, 59)  # rows of grid level 7 from the equator, from which tiles are twice as wide again


def span(level, y):
    """How many of the narrowest tiles of its level a tile of row y is wide."""
    if level < BAND: return 1
    row, half = y >> level - BAND, 2 ** (BAND - 1)
    out = half - 1 - row if row < half else row - half
    return 2 ** sum(out >= start for start in WIDENS)


def bounds(level, x, y):
    """West, south, east and north, in degrees."""
    high = 180 / 2 ** level
    wide = high * span(level, y)
    return x * wide - 180, y * high - 90, (x + 1) * wide - 180, (y + 1) * high - 90


def touching(level, w, s, e, n):
    """The tiles (x, y) that a box in degrees touches."""
    k = 2 ** level / 180
    return [(x, y) for y in range(int((s + 90) * k), int((n + 90) * k) + 1)
            for x in range(int((w + 180) * k / span(level, y)), int((e + 180) * k / span(level, y)) + 1)]
