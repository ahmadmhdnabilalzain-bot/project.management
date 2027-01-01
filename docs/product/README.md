# Product documentation

| Document | Purpose |
| --- | --- |
| [`VISION.md`](VISION.md) | Who the product serves, its principles and release strategy (R1–R5) |
| [`UPGRADES.md`](UPGRADES.md) | Additions beyond the owner's blueprint (U-NN) |
| [`competitor-gaps.md`](competitor-gaps.md) | What CMiC, Odoo, Zoho FSM and Fieldwire offer and we do not, with the decision on each |
| [`source/uae-construction-pm-module-blueprint.md`](source/uae-construction-pm-module-blueprint.md) | The owner's blueprint, verbatim (L-014). Never edit it; add to the specs instead |
| [`TRACEABILITY.md`](TRACEABILITY.md) | Every blueprint item (BP ID) mapped to its module spec and release |
| [`modules/`](modules/) | Module specifications built from [`modules/TEMPLATE.md`](modules/TEMPLATE.md) |

## Module specs

| Spec | Blueprint sections | Key upgrades / ledger |
| --- | --- | --- |
| `01-platform-core.md` | §1 Architecture & stakeholders, §17 Cross-cutting | U-01–U-14; L-016, L-020, L-023, L-026 |
| `02-document-control-and-approvals.md` | §3 Authorities & NOCs, §4 Engineering, BIM & document control | U-05, U-06 |
| `03-planning-progress-and-meetings.md` | §5 Planning, scheduling & project controls | U-15–U-18, U-20, U-23; L-024, L-025 |
| `04-quality-hse-and-handover.md` | §6 QA/QC, §7 HSE, §13 Sustainability, §15 T&C, handover & DLP | U-11, U-21, U-22, U-28, U-29 |
| `05-commercial-and-contracts.md` | §2 Tendering & estimation, §11 Contracts & subcontracts, §14 Risk, bonds, insurance & disputes, §16 Developer & sales | U-24–U-26 |
| `06-resources-and-supply-chain.md` | §8 Labour & WPS, §9 Procurement & customs, §10 Inventory, batching & plant | U-19, U-27, U-30 |
| `07-finance-and-tax.md` | §12 Finance, VAT and corporate tax | — |

The AI opportunities in every spec feed U-31 to U-37 (ADR-0008).

## Requirement IDs

Blueprint item `BP-<section>.<subsection>.<n>` is the n-th top-level bullet in
that subsection of the source file. Nested bullets add a letter
(`BP-2.2.2a`). A section with no subsections (§16) uses subsection `0`
(`BP-16.0.1`).
