# Architecture Decision Records

An ADR records one decision that is hard to reverse or surprising without its
context, together with the reasoning and trade-offs behind it (see ADR-0001).

- **Create one** by copying `TEMPLATE.md` to `NNNN-kebab-case-title.md`, where NNNN is the next free number, and adding it to the index below in the same PR.
- **Never rewrite** an accepted ADR. Write a new ADR and set the old one's status to `Superseded by NNNN`.
- **CI checks** numbering, headings, status and date lines, and that every ADR is listed in this index.

## Index

| ADR | Title | Status |
| --- | --- | --- |
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions | Accepted |
| [0002](0002-agent-orchestration-model.md) | Agent orchestration model | Accepted |
| [0003](0003-repository-as-single-source-of-project-state.md) | Repository as the single source of project state | Accepted |
| [0004](0004-technology-stack-modular-monolith.md) | Technology stack: TypeScript modular monolith | Accepted |
| [0005](0005-multi-tenancy-access-control-and-data-residency.md) | Multi-tenancy, access control and data residency | Accepted |
| [0006](0006-uae-regulatory-rule-packs.md) | UAE regulatory rules as effective-dated rule packs | Accepted |
| [0007](0007-universal-attachments-and-document-pipeline.md) | Universal attachments and the document pipeline | Accepted |
| [0008](0008-ai-assistant-integration-boundary.md) | AI assistant integration boundary | Accepted |
| [0009](0009-hosting-and-deployment.md) | Host on AWS Middle East (UAE) and deploy with OpenTofu and GitHub OIDC | Accepted |
| [0010](0010-site-devices-kiosks-and-qr-access.md) | Site devices, kiosks and anonymous QR access | Accepted |
| [0011](0011-browser-session-model-bff.md) | Browser session model: backend-for-frontend with server-side sessions | Proposed |
| [0012](0012-deployment-targets-and-portability.md) | Deploy to any UAE-capable provider through a portability contract | Proposed |
| [0013](0013-event-transport-transactional-outbox.md) | Event transport: transactional outbox relayed to BullMQ consumers | Proposed |
| [0014](0014-approval-and-workflow-engine.md) | Build the approval and workflow engine in-house on PostgreSQL | Proposed |
| [0015](0015-notifications-and-my-work-inbox.md) | Build notifications and the My Work inbox as outbox consumers with signal-only real-time delivery | Proposed |
| [0016](0016-search.md) | Search records and attachment text inside PostgreSQL, behind a search port | Proposed |
| [0017](0017-document-generation-and-exports.md) | Document generation and exports | Proposed |
| [0018](0018-observability.md) | Observe the platform with OpenTelemetry and redact by allow-list inside each process | Proposed |
| [0019](0019-backup-dr-and-data-lifecycle.md) | Back up, recover and retire data: backup, disaster recovery and the tenant data lifecycle | Proposed |
| [0020](0020-in-app-chat.md) | Build in-app chat on PostgreSQL with signal-only real-time delivery and a policy-evaluated reach rule | Proposed |
| [0021](0021-phone-app.md) | One phone app for all installations, signed in with bearer tokens | Proposed |
