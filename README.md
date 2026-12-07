# project.management

A project-management product. It is built by an AI engineering team (a leading
Claude session that delegates to Claude workers) under the owner's business
direction.

> **Status:** Phase 0 (foundation & governance) is complete. Phase 1 (product
> discovery) is waiting on business direction. See [`docs/ROADMAP.md`](docs/ROADMAP.md).

## Start here

| If you are… | Read |
| --- | --- |
| A Claude session picking up the work | [`CLAUDE.md`](CLAUDE.md), which loads automatically and imports the handover |
| The owner checking progress | [`docs/HANDOVER.md`](docs/HANDOVER.md) and [`docs/ROADMAP.md`](docs/ROADMAP.md) |
| Reviewing what the owner asked for | [`docs/LEDGER.md`](docs/LEDGER.md) |
| Contributing code | [`docs/ENGINEERING_STANDARDS.md`](docs/ENGINEERING_STANDARDS.md) and [`docs/AGENT_PLAYBOOK.md`](docs/AGENT_PLAYBOOK.md) |
| Looking for why something was decided | [`docs/decisions/`](docs/decisions/README.md) |
| Reporting a vulnerability | [`SECURITY.md`](SECURITY.md) |

## Local checks

```bash
make check
```

This runs the same checks as CI: markdown lint, governance checks with their
unit tests, and workflow lint. Run `make help` to list the individual targets.

## Licence

No licence has been chosen yet, so all rights are reserved by default even
though the repository is public. The owner is deciding this (see
[`docs/HANDOVER.md`](docs/HANDOVER.md)).
