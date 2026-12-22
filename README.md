# project.management

A construction project-management platform for the UAE market, meant to be the
one tool a construction site needs. The client, its consultants and the main
contractor work on the same project record, from tender to handover, each in
their own portal. Subcontractors and labourers are on record, without a login.
Every client gets its own copy and its own installation. See
[`docs/product/VISION.md`](docs/product/VISION.md).

It is built by an AI engineering team (a leading Claude session that delegates
to Claude workers) under the owner's business direction.

> **Status:** the product is specified and designed, and most of the platform
> core is built. The first release is being built module by module. Little of it
> can be clicked yet: the web app has the frame and its first screens. The first
> story to work from end to end is a consultant's stamped review of a drawing.
> See [`docs/HANDOVER.md`](docs/HANDOVER.md) for today's state.

## What is in here

| Path | What it holds |
| --- | --- |
| [`apps/api`](apps/api) | The server: sign-in, permissions, approvals, documents, notifications, attendance |
| [`apps/web`](apps/web) | The web app, in English and Arabic |
| [`packages`](packages) | Shared parts: permissions, rules, forms, charts, progress, signatures, document templates |
| [`client`](client) | What makes a client's copy theirs: name, logo, colours, wording, modules |
| [`infra`](infra) | Containers, the Helm chart, the key store and the demo environment |
| [`docs`](docs) | Product, designs with mock-ups, decisions, security and runbooks |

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
