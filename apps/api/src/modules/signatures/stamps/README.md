# Company stamps

The register of a company's own stamps and of the people who may apply them (design
`docs/design/digital-signatures-basic.md` section 9). Routes under `/v1/org-stamps`.

| Question                                              | File                                   |
| ----------------------------------------------------- | -------------------------------------- |
| The routes, the fresh sign-in and the idempotency key | `stamp.controller.ts`                  |
| The life of a stamp: who may do what in which state   | `stamp.service.ts`                     |
| What is taken as an image                             | `stamp-image.ts`                       |
| Statements and row shapes                             | `stamp.repository.ts`, `stamp.view.ts` |
| Tables and who reads them                             | `stamp.schema.ts`                      |
| The company acted for                                 | `stamp.actor.ts`                       |

## On a signed review

A consultant's or contractor's signed review draws the image of the company's active review stamp on
the stamped file and on the review sheet (there in place of the words), when the signer is one of its signatories (`registered-seals.ts`). Otherwise the
stamp is words only and the decision goes through. Each drawing is audited as `stamp.seal_drawn`
under the record. A stamp with no seal on it? Check, in this order: the decision was signed, the
stamp is `review` and `active`, nobody asked to revoke it, its current version is not revoked, and
the signer is on its list.

## When something is refused

| Code                               | Look at                                                                          |
| ---------------------------------- | -------------------------------------------------------------------------------- |
| `404`                              | The stamp belongs to another company than the one the caller acts for            |
| `STAMP_STATE_INVALID`              | The log line has the reason in the message: `The stamp does not allow this: ...` |
| `STAMP_IMAGE_INVALID`              | Same: `The stamp image is refused: ...`                                          |
| `STEP_UP_REQUIRED`                 | Versions, activation and revocation need a sign-in of the last five minutes      |
| `SERVICE_UNAVAILABLE` on an upload | The virus scanner or the object store                                            |

Every change writes an audit record with `recordType` `org_stamp`.
