"""Assign map and survey samples to the square that actually contains them."""

import numpy as np
from scipy.spatial import cKDTree


def covering_cells(centers, points):
    # Minimize Chebyshev distance. A closer Euclidean center can be in
    # another row and outside the sample's square on staggered grids.
    index = cKDTree(centers)
    distance, cell = index.query(points, k=2, p=np.inf)
    if np.any(distance[:, 0] > 600.001):
        outside = np.flatnonzero(distance[:, 0] > 600.001)[0]
        raise ValueError(f"Outside the study squares at {points[outside]}")
    owners = cell[:, 0].copy()
    for i in np.flatnonzero(distance[:, 0] == distance[:, 1]):
        # Exact seams belong to the earliest label in the recorded order.
        owners[i] = min(index.query_ball_point(points[i], distance[i, 0], p=np.inf))
    return owners
