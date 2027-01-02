# Signatures

Design: `docs/design/digital-signatures-basic.md`. This folder holds the seal keys (slice S2) and
the signing of a step decision and the checking of signatures (M03-4a).

## Seal keys

- One active Ed25519 key per tenant, named `seal.<tenant>.<epoch>` at the key port. The private half
  never leaves the provider. `signature_key` keeps every public half for good.
- To seal: `ensureActive(tenantId)` once, then in the signing transaction `lockActive(tx)` and
  `keyPort.sign(kid, sealMessage(digest))`. The lock stops a rotation retiring the key in between.
  `signedAt` of the seal is the one `lockActive` returns: the database clock, never the caller's.
- To verify: `find(tx, kid)`. It needs no key provider.

## Rotation and compromise

`pnpm --filter @pm/api keys:rotate-seal <tenant-uuid>` rotates a key older than twelve months, so
it can run on a schedule. No scheduler runs it yet.

| Flag                         | Effect                                                                                                         |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `--now`                      | Rotates whatever the key's age                                                                                 |
| `--compromised <kid> <time>` | Marks the key from that instant, and replaces it if it was active. Again with an earlier time moves it earlier |

A compromise is marked first and needs no key store. If the new key cannot be made then, nothing
can be sealed until the same command, or the scheduled run, makes it.

## Signing

A step is signed only by the request that decides it (RULINGS §25):

1. `POST /v1/projects/{projectId}/signatures/challenges` (`If-Match`: the record version) checks
   what the decision would be refused for (permission and `signature:create`, step open, outcome,
   intent, required comment, money in the comment), asks for a fresh sign-in, fixes what is signed
   and returns what the signer is shown. Ten a minute for one person, counted
   in the audit chain over the whole installation (429 with `Retry-After`).
2. `POST /v1/projects/{projectId}/workflow/steps/{stepId}/decisions` with `signature` in the body.
   In one transaction: step-up check, the engine's locks (`lockForDecision`), `CommitService`, the
   decision, then `signature.created`. A replay of the same key signs nothing.

The level is the template step's `signatureMinAcr`, or `pm-mfa`. `StepSignatureVerifier` is what the
engine asks before a decision carries a signature: the actor's own, made for the company they decide
for, a signature (not an acknowledgement or a stamp) for that step, cycle and outcome with an intent
that fits the outcome, at most five minutes old (else `REFERENCE_INVALID`). A person signs a step
once in a cycle.

| Module             | Holds                                                                              |
| ------------------ | ---------------------------------------------------------------------------------- |
| `SigningModule`    | Services without routes. The workflow module imports it                            |
| `SignaturesModule` | The signing and checking routes. It imports the workflow module, hence two modules |

A record module injects `SignableRecords` and registers its `SignableRecordPort`. The port puts the
`outcome` and `commentSha256` it is given into the snapshot and the outcome into `context.outcome`.
Submittals register `signableSubmittal`: it loads by record and step, refuses a step of
another submittal, holds the submittal row until the commit, and names a PDF by the hash of its
canonical copy. While a copy is missing the submittal accepts no signature. The consultant's step of
the default submittal chain asks for a signature. Without browser sessions the step-up check is
`UNWIRED_STEP_UP`, which refuses every signature; without a key provider nothing can be sealed.

### Which tables hold the evidence

A table holds one access class (rulings R9, R9-GRT), so the evidence follows the signed record:

| `recordClass` of the port | Record                             | Evidence tables                                                 |
| ------------------------- | ---------------------------------- | --------------------------------------------------------------- |
| `GRT`                     | Shared by grant (submittals)       | `grt_signature_*`, `grt_signed_subject`, `prv_signature_detail` |
| `WSH`                     | Read by every party of the project | `signature_*`, `signed_subject`, `prv_wsh_signature_detail`     |

Both sets come from one definition (`evidenceTables` in `signature-evidence.schema.ts`), so they
cannot drift. A write takes the set of the port's class; a read by id asks both (`evidence-tables.ts`).
A record type keeps its class for life: changing it would split one record's chain.

To sign a new record type, a module registers a port and passes `signatureEventId` to the approval
engine. Nothing in this module changes. The port says:

- `recordClass`: the class of the record's own table;
- `snapshot`: the bytes the signer was shown. Only the signer's company reads them, so amounts may
  be in them;
- `fullyVisible`: false when the caller may not read all of what they would sign.

## Reading signatures

`SignatureHistory` lists the signatures of one record and verifies each from its stored rows as it
is read: seal, chain, columns, the signed files (`SignableRecordPort.storedFiles`) and the
`signature.created` audit event (`findAnchor`). The record's module says which steps the caller may
see and serves the route (submittals: `GET .../submittals/{submittalId}/signatures`). A verdict
other than `valid` is logged with its finding codes.

## Checking a signature

Each route needs `signature:verify` on the record. What the caller reads of the record, and which of
its steps, is answered by the record type's `SignatureReadingPort` (submittals:
`submittal-signature.reading.ts`). A record type without one answers 404.

| Route (under `/v1/projects/{projectId}/signatures`) | Answers                                                                                  |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `POST .../{signatureId}/verify`                     | The verdict and every finding                                                            |
| `POST .../verify-file` `{ sha256 }`                 | The signatures that cover those bytes: signed, the upload behind them, or made from them |
| `GET .../{signatureId}/evidence-bundle`             | The bundle `@pm/signature-core` verifies offline                                         |

The browser hashes the file, so the file is never uploaded. The bundle is refused (422
`SIGNATURE_SUBJECT_NOT_VISIBLE`) when an earlier signature of the record is of a step the caller does
not read, because its envelope would say that the step was signed, and when.

The bundle holds the signer's login identifiers, so only the signer's company takes it (403 for
another company, which can still verify on the server). The same holds inside the chain: an earlier
signature of another company is passed on as its position, digest, company name and time, never its
envelope (`withheld`, design 5.4).

A damaged record verifies as `invalid`, with the failing findings, for whoever may check it; its
bundle is refused (422 `SIGNATURE_EVIDENCE_DAMAGED`). A statement that no longer says which step it
was made on also makes the record's signature list fail, and the log names the signature.

Every check is one `signature.verification_run` audit event, and one that is refused after the route
admitted the caller is one `signature.verification_refused` event with the problem code. Thirty of the
two together a minute is the limit for one person. An `invalid` verdict adds `signature.verification_failed`, and a bundle
`signature.evidence_exported`.

| Refusal                       | Cause                                                                                  |
| ----------------------------- | -------------------------------------------------------------------------------------- |
| `NOT_FOUND`                   | No such challenge for this person, company, session and project, or the record is gone |
| `STALE_VERSION` (409)         | The record changed since the challenge, or somebody else signed it at the same time    |
| `RATE_LIMITED` (429)          | More than ten challenges, or thirty checks, by one person in a minute                  |
| `STEP_UP_REQUIRED`            | The sign-in is older than five minutes, too weak, or not in the tenant's audit chain   |
| `SIGNATURE_CHALLENGE_USED`    | The challenge made a signature already                                                 |
| `SIGNATURE_CHALLENGE_EXPIRED` | The challenge is older than five minutes                                               |
| `SIGNATURE_KEY_UNAVAILABLE`   | No active seal key, or the key store did not seal (see the cause). Nothing is recorded |

A failure of the signer's person key answers with that module's own code, not
`SIGNATURE_KEY_UNAVAILABLE`, and nothing is recorded either.

**Lock order of a decision.** The record and the workflow instance first, then the challenge, and
the tenant's audit lock last. So whoever calls `commit` for a step decision calls
`WorkflowEngineService.lockForDecision` before it, and `recordAudit` after the decision: otherwise a
recall at the same time can deadlock with the signer.

## Revoking a signature

`POST /v1/projects/{projectId}/signatures/{signatureId}/revoke` `{ reasonCode }` takes a signature
back for a fault of the evidence. A decision is never changed by it: a check of the signature answers
`revoked`, and `signature.revoked.v1` tells the module that owns the record.

- **Who.** `signature:revoke` on the record, in the signer's own company, and never the signer.
  `nextRevocationStep` (`domain/revocation-rules.ts`) is the whole rule; the row policies repeat the
  company and signer parts in the database.
- **Second factor.** As for signing: a sign-in with `pm-mfa`, not older than
  `FRESHNESS_SECONDS`, asked of both people where two revoke. It is asked only of a caller who may
  revoke, so that a 401 tells nobody else anything.
- **Who is told** (`signature-revocation.notifications.ts`): people of the other companies who sent
  the record or held a step of it (`workflow_record_participants`), and only those who read the step
  that was signed. The notice has no reason. A record type that can be signed has its reading in
  `signatureReadings()` (`notification-sources.ts`); a test fails when one is missing.
- **Two people** where the record's port says `revocationApprovals: 2` (a financial or contract
  record, such as a variation). The first call is recorded as a request and answers
  `awaiting_second_person`; a second person revokes by asking for the same reason. The first
  request counts only while its author may still revoke it (`services/revocation-requesters.ts`),
  so a person who has lost the role, left, or whose account was closed revokes nothing. A request
  does not expire and cannot be withdrawn.
- **What is kept.** One sealed, append-only row per signature (`*signature_revocation`), under its
  own seal domain. A row that no longer matches its seal makes the signature `invalid`.
- There is no free text: a record every party of a project reads must hold none.

## Troubleshooting

| Symptom                                     | Cause and fix                                                                                                       |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `KEY_STORE_DENIED` when a first key is made | The token's policy does not allow Ed25519 keys in `transit-signing` (`infra/key-store/policies/pm-person-data.hcl`) |
| `PROVIDER_NOT_CONFIGURED`                   | `CRYPTO_KEY_PROVIDER` is not set                                                                                    |
| `SIGNATURE_KEY_UNAVAILABLE`                 | No key yet, or a compromised key has no successor: run `--now`                                                      |
| `SEAL_KEY_NOT_REPLACED`                     | The mark is saved; the key store failed (the line before says how). Run the same command again                      |
| `No tenant with this id`                    | The id is wrong                                                                                                     |

## Signing a record of the approval engine

A module whose step says `signatureRequired` gives an `EngineRecordSource`
(`services/engine-record-signing.ts`) and registers
`engineRecordSigning(source)` with `SignableRecords` in `onModuleInit`:

- `load`: the record's reference, row version, title and the fields a signature
  stands for. A field that only some companies read needs an unguessable value
  beside it, because every reader of the record reads the hash of the fields;
- `read`: the module's own rule for who reads the record's approval;
- `revocationApprovals`: 2 for a financial or contract record, else 1.

The step, cycle, outcome, comment, accepted acts and the check routes are the
same for every record. The variation (`variations/variation.signing.ts`) is the
first.
