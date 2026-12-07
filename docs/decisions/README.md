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
