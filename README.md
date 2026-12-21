# project.management

A construction project-management platform for the UAE market, meant to be the
one tool a construction site needs. Developers, consultants, contractors and
subcontractors all work on the same project record, from tender to the end of
the defects liability period. See [`docs/product/VISION.md`](docs/product/VISION.md).

It is built by an AI engineering team (a leading Claude session that delegates
to Claude workers) under the owner's business direction.

> **Status:** Phase 0 is complete. Phase 1 (product specification) and Phase 2
> (architecture and scaffolding) are in progress. See [`docs/ROADMAP.md`](docs/ROADMAP.md).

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
make install   # once: install dependencies from the lockfile
make check
```

`make check` runs markdown lint, the governance checks with their unit tests,
workflow lint, secret scan, and the code checks (lint, typecheck, test, build).
Workflow lint and secret scan are skipped when `actionlint`, `zizmor` or
`gitleaks` is not installed. The integration tests need Docker, and so do the
web edge behaviour tests, which are skipped without it.

It is not everything CI runs. CI also has:

- `make helm-check` (needs `helm` and `kubeconform`): the Helm chart;
- the migration draft check on a pull request against `main`;
- `caddy validate` of both edge configurations;
- the web end-to-end and accessibility tests
  (`pnpm --filter @pm/web exec playwright test`);
- CodeQL, the dependency audit and review, the SBOM, and the scan of the
  dev-stack images.

Run `make help` to list the individual targets, and see
[`docs/development.md`](docs/development.md) for setup, running the API locally,
environment variables and troubleshooting.

## Licence

Proprietary. All rights reserved (L-021). The repository is public during the
build (L-008), but no licence is granted to use, copy, modify or distribute
the code.
