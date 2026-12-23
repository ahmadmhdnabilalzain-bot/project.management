"""Every sheet: file name, builder, revision, and what the seed calls it."""

from sheets import toilet_core

_TOILET = {"title": "Level 5 toilet core, shop drawing"}

SHEETS = (
    ("ARC-SD-501-A", toilet_core.build, "A", _TOILET),
    ("ARC-SD-501-B", toilet_core.build, "B", _TOILET),
)
