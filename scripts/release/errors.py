"""The one error the release tools raise. Its message says what is wrong and what to do."""

from __future__ import annotations


class ReleaseError(Exception):
    """A precondition failed or a step could not be done. Nothing was published after it."""
