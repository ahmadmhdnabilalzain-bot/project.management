"""Which permissions a demo persona holds, read from spec 01 through the catalogue generator.

The spec is the single source: the API's generated role grants and this check cannot disagree.
Attribute conditions (A1 to A8) and record scope are not modelled, so this proves that a role
*can* take a step, not that it can on every record.
"""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

import check_permission_catalogue as cpc
import gen_permission_catalogue as gen

ROOT = Path(__file__).resolve().parent.parent


@lru_cache(maxsize=1)
def role_grants() -> tuple[dict[str, frozenset[str]], frozenset[str], frozenset[str]]:
    """(role id -> permissions, baseline permissions everyone holds, the whole catalogue)."""
    text = (ROOT / cpc.MODULES_DIR / cpc.CATALOGUE_FILE).read_text(encoding="utf-8")
    lines = text.splitlines()
    ceilings, _ = gen.parse_party_ceilings(lines)
    roles = gen.parse_roles(lines, gen.party_class_labels(lines, ceilings))
    gen.apply_additions(lines, roles)
    gen.apply_prose_conditions(lines, roles)
    gen.resolve_aliases(roles)
    return (
        {role.id: frozenset(role.permissions) for role in roles},
        frozenset(gen.parse_baseline(lines)),
        frozenset(gen.parse_catalogue_order(text)),
    )
