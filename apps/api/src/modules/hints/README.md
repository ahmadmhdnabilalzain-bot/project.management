# Hints on submittals (M20)

Design: `docs/design/ai-review-hints.md`. Hints are suggestions: no workflow step, gate or review
code reads one.

| File                                           | What it holds                                                                         |
| ---------------------------------------------- | ------------------------------------------------------------------------------------- |
| `seed/check-catalogue.v1.json`, `catalogue.ts` | The checks of release 1 (classes a and b), validated at load, with a content hash     |
| `code-corpus.ts`                               | The port that supplies clauses of codes in a project's basis, at the edition in force |
| `fixture-code-corpus.ts`                       | Invented clauses, for tests. Real texts need a recorded written permission            |
| `applicable-checks.ts`                         | Which checks a run carries out; a citing check is off without a clause                |
| `citations.ts`                                 | A hint cites only a supplied clause, and its reference is filled from that clause     |

The switches are the shared AI tables of the assistant (M19-1a), with the feature `hints`. The
catalogue stays beside the module and not in a package of its own, unlike design §2.1: one reader,
and the API image copies it with the sources.
