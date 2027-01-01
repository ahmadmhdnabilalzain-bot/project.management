"""The one gate for everything that leaves this machine: a dry run says it and does not do it."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass


@dataclass(frozen=True)
class Publisher:
    dry_run: bool
    say: Callable[[str], None] = print

    def __call__(self, description: str, action: Callable[[], object]) -> object:
        if self.dry_run:
            self.say(f"dry run, not done: {description}")
            return None
        self.say(description)
        return action()
