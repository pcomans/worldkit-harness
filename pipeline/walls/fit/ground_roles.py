"""A physical wall footprint is installed on one grade. It has no interior yard."""

import numpy as np


def grade_stations(model, ledger, plan):
    """Use the same crease membership in the height field and the cached TIN."""
    if list(ledger) != list(plan["members"]):
        raise ValueError("Unexpected wall order in ground recipe")
    area = np.array(
        [m.get("roles", {}).get("area") == "yes" for m in ledger.values()], bool
    )
    if len(plan["way"]) != len(model["active"]):
        raise ValueError("Unexpected number of guide stations")
    return model["active"] & ~area[plan["way"]]
