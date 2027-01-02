# Material samples (M16)

A sample is a submittal of kind `material_sample` (design: `docs/design/material-samples.md`). Number,
review, files and grants are document control's. This module adds what only a sample has.

| File                     | Holds                                                                                                            |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `sample.service.ts`      | Create, read, save, sample log                                                                                   |
| `sample.hooks.ts`        | The submit rules and the copy to a new revision, plugged into document control through `MaterialSamplesRegistry` |
| `domain/sample-rules.ts` | What is still missing, and who may answer for a material                                                         |
| `sample.schema.ts`       | Three tables, each a part of a submittal revision (class GRT)                                                    |

Rules worth knowing:

- Every row belongs to a revision, so a draft of the next revision is private, as the revision is.
- The module is switched off with `samples`; a `material_sample` is then an ordinary submittal.
- The register (`register/`) is written by the approval itself. Every company active on the project
  reads it, without limit by trade or place; a suspended company reads and writes nothing.
- A replacement supersedes whatever now stands for the sample it names.
- An approved sample takes a new revision. The earlier approval stands until the new one is
  answered: approved replaces it, sent back keeps it, rejected ends it (`ended_by_revision_id`).
- Not built yet: the overlap warning (design 3.3), custody and labels (M16-3a), installed checks
  (M16-4a), screens (M16-5b). Design 12.5 says what is owed.
- Look for `material_sample.save` and `material_sample.log` in the audit log.
