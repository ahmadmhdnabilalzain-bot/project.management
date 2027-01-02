# Owner brief

The weekly brief of the developer and the PMC (design
[`client-decisions-and-owner-brief.md`](../../../../../docs/design/client-decisions-and-owner-brief.md)
section 7). So far: the dataset, read for the signed-in person at
`GET /v1/projects/{projectId}/owner-brief`.

## How a section gets in

Each module registers a `BriefSectionSource` with `platform/briefs` when it starts. A module that
is switched off registers nothing, so its section is left out. A source reads in the viewer's own
scope, through its module's visibility, in its own transaction.

| Section                             | Source                                                    |
| ----------------------------------- | --------------------------------------------------------- |
| `progress`                          | `modules/progress/progress.brief-section.ts`              |
| `delays_by_cause`, `current_issues` | `modules/blockers/blocker.brief-sections.ts`              |
| `upcoming_inspections`              | `modules/quality/inspections/inspection.brief-section.ts` |

## Troubleshooting

- A section with `status: "failed"` wrote `A section of the owner brief failed.` to the log, with
  `sectionId`, `projectId` and the error.
- `403`: the reader is not the developer or the PMC, or lacks the permission of one section. The
  brief is never served with fewer sections for that reason.
- A missing section: its module is switched off on this installation.

## Not here yet

The weekly run (`nextBriefRun` holds its timing and nothing calls it), the Reports entry, the PDF,
the notification and the email. The sections for decisions, approvals, minutes, deviations,
variations and inspection results.
