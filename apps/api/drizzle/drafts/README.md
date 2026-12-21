# Draft migrations

A slice writes its migration here as `<slice-id>.sql`, for example `M02-4a.sql` or `P-CAT.sql`.
A slice id matches `^(P-[A-Z0-9]+|M\d{2}-\d+[ab]?)$`.

- A draft has **no number, no journal entry and no snapshot**, so two slices never collide.
- The test harness applies every numbered migration, then every draft in slice-id order
  (digits compare as numbers: `M02-4a` before `M02-10`). A branch with a draft is green on its own.
- A draft must not depend on another draft. A slice that needs another slice's tables waits for it.
- Write it like a numbered migration: plain SQL, statements separated by `--> statement-breakpoint`.
- A branch adds either a draft or a numbered migration, never both.
- This folder holds only this README on `main`. At merge, the leader runs
  `scripts/renumber_migrations <slice-id>`, which moves the draft to the next `NNNN_<name>.sql`,
  adds its snapshot and journal entry, and commits it. See "Migrations" in `docs/development.md`.
