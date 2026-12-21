# Design: R1 basic digital signatures and organisation stamps

- **Status:** Draft, written by a worker session for the leader. Implementers follow it slice by slice (section 12).
- **Upgrade covered:** U-14 (`docs/product/UPGRADES.md`): drawn or typed signatures on mobile in R1, UAE PASS signing in R4. Spec 01 section 10 (signature requirements), section 4.2 (`signature_event`), rule R-25 and acceptance criterion AC-26.
- **Ledger:** L-016 (attachments on every record), L-023 (every party is first class), L-026 (RBAC plus ABAC), L-041 (company stamp, relayed by the leader), and the scope addendum relayed with L-042 to L-044 (PR #52, not on `main` when this was written): scope ends at handover, and a record-only party's stamped document is an uploaded attachment, not a platform signature.
- **Decisions it builds on:** ADR-0005 (tenancy, key encryption), ADR-0007 (content-addressed documents), ADR-0008 (AI boundary), ADR-0011 (sessions and step-up, PR #29, proposed), ADR-0012 (key-management port, in progress), ADR-0013 (outbox, thin events), ADR-0014 (approval engine, PR #43, proposed), ADR-0017 (generated-document hashes, written in parallel, not yet readable).
- **Sibling design:** `docs/design/02-document-control.md` (branch `claude/p4-design-document-control`, not merged when this was written). It decides where stamps are applied in the review chain and expects the objects defined in section 9.
- **Not covered:** UI layouts, the UAE PASS integration itself (`docs/research/uae-pass.md`, PR #50), where each stamp sits in a review chain (document control owns that), and legal advice. Section 13 lists the counsel questions.

## 1. Summary and what a signature is here

A **basic signature** is a platform-held evidence record that a named, authenticated person confirmed a stated intent about one exact version of one record and its attachments, at a server-recorded time, after a fresh re-authentication. The platform seals the record with a key from the key-management port and anchors it in the audit chain.

It is **not**:

- a qualified electronic signature, and not an advanced one (section 2.2 explains why we do not claim that);
- proof by the drawn image. The image is a visual mark only (section 4.5);
- a certificate-based signature that a third party can verify without us. R4 adds that (section 8).

Leader rulings applied (from the brief):

| ID | Ruling | Where used |
| --- | --- | --- |
| LR-1 | Users are identified by the verified token `sub`. A tenant user links to an identity only by an accepted invitation, never by email, mobile or a UAE PASS UUID | Sections 4.2, 8 |
| LR-2 | Routine site approvals use simple or advanced signatures. Qualified only where a statute or the contract requires it. Counsel confirms | Section 2 |
| LR-3 | The audit log stores identifiers and hashes only | Sections 4.7, 6 |
| LR-4 | Generated documents carry a SHA-256 (ADR-0017) | Section 5.4 |

## 2. Where signatures are needed, and at what level

### 2.1 Levels

| Level | Meaning | Release | How it is produced |
| --- | --- | --- | --- |
| `basic` | Platform-sealed evidence record of an authenticated person's intent (this design). Treated as a simple electronic signature with strong evidence | R1 | Section 4 |
| `advanced` | UAE PASS signature by a user at SOP2 or SOP3 | R4 | Section 8 |
| `qualified` | UAE PASS signature by a user at SOP3, if counsel confirms the provider is a qualified trust service provider | R4 | Section 8 |

Each template declares `signature_level_min` (default `basic`) and `signature_acr_min` (section 4.4). The server enforces both at signing and again at verification, so lowering a template later cannot make an old signature look stronger than it was.

### 2.2 Legal position (design input, not legal advice)

Facts below come from `docs/research/uae-pass.md` section 4.3 (PR #50) and from the leader's review of this design, both checked against the TDRA English translation of Federal Decree-Law No. 46 of 2021. This session did not itself re-read the law. The translation is unofficial and the Arabic text prevails. The Executive Regulation is Cabinet Resolution No. (28) of 2023. Its content was not read by anyone: **UNVERIFIED**.

| Article | Point | Effect on this design |
| --- | --- | --- |
| 18(1) | Electronic form alone does not bar admissibility of an electronic signature or record as evidence | Basic evidence is admissible in principle. Weight is a matter for the court |
| 28(2) | Any form of e-signature may be used unless another law says otherwise | Basic is legitimate for routine approvals unless a sector rule says otherwise |
| 28(7)(c)–(d) | A government entity may set the signature form, the security level and how the signature is affixed | A government client (RTA, DEWA and others) can require more than basic. Templates carry `signatureLevelMin` so a client rule becomes data (counsel question 1) |
| 8(1) | A signature requirement is met if the means identifies the person and shows intent, and the means is qualified for the purpose, or meets the identification test alone or with other evidence | Why we collect intent, identity, authentication freshness and corroborating evidence |
| 19 | An advanced e-signature has four limbs: (1) it is completely and exclusively associated with the signatory and under their control, (2) it identifies the signatory, (3) it detects any modification, and (4) it meets the technical requirements set by the Executive Regulation | Our basic seal meets limbs 2 and 3. It does **not** meet limb 1, because the sealing key is held by the platform and not under the signer's control. So we do not claim "advanced". Limb 4 depends on the Executive Regulation (**UNVERIFIED**). Counsel confirms |
| 18(3), 20(1) | A qualified e-signature equals a handwritten one when made with a valid qualified certificate and device | Not reachable in R1. R4 path in section 8 |
| 18(5) | A qualified date and time needs a Qualified Electronic Time Stamp | Our server clock is **not** a qualified time. Time is evidence only. A qualified time stamp is an R4 option (counsel question 5) |
| 28(5)–(6) | Government entities must accept e-signatures and may issue approvals electronically | Supports use with government clients. Which approvals need a qualified signature is a sector question (counsel, section 13) |
| Electronic seal | The law has a seal concept for legal persons (the UAE PASS docs list eSeal signing). Its text was not read: **UNVERIFIED** | Our organisation stamp (section 9) is **not** an electronic seal. The UI and PDFs never use that word |

Wording rule for every screen, PDF and export: "Electronic approval recorded by the platform". Never "digitally signed", "certified" or "qualified" for `basic`.

### 2.3 Signature points in the specs

Each row is a place where a spec says a signature (U-14) is part of the transition. All are **R1** unless the spec says otherwise. The default level is `basic`. Rows marked **MFA** set `signature_acr_min = pm-mfa` by default (section 4.4). "Workflow" means the decision runs on the ADR-0014 engine, and the signature is bound to the step.

| Spec | Record and transition | Signer (default) | Kind | MFA |
| --- | --- | --- | --- | --- |
| 01 section 5.1 | Any approval-engine step whose template sets `signature_required` (ADR-0014 D3) | The step assignee or delegate | `signature` | per template |
| 02 | `submittal_review` row: each review step carries a signature | Consultant reviewer | `signature` | no |
| 02 | Permit and NOC: awaiting owner sign-off to ready to submit (`noc:approve`) | Developer representative | `signature` | no |
| 02 | Transmittal receipt acknowledgement, internal recipient | Recipient with a login | `acknowledgement` | no |
| 02 | Letters and instructions (EI, AI): receipt acknowledgement | Contractor recipient with a login | `acknowledgement` | no |
| 02, L-041 | Submission stamp on each primary PDF of a submittal revision | Authorised signatory of the submitting organisation | `stamp_application` | no |
| 03 section 5.1 | DSR counter-sign (`dsr:approve`) | Consultant resident engineer | `signature` | no |
| 03 section 5.2 | MoM approval (IssuedForComment to Approved). Auto-approval is not a signature | Chair or configured approver | `signature` | no |
| 03 section 5.2 | MoM distribution acknowledgement | Recipient with a login | `acknowledgement` | no |
| 03 section 5.4 | Progress certification (consultant) | Consultant resident engineer | `signature` | **yes** |
| 03 section 8.2 | Report profile `signers[]` (prepared-by, approved-by) | Per profile | `signature` | per profile |
| 04 | ITP approve or reject | Consultant resident engineer | `signature` | no |
| 04 | WIR result (Approved, Approved with comments, Rejected) | Consultant inspector, and requester where the checklist requires | `signature` | no |
| 04 | Permit to work authorise, and daily renewal | Permit authoriser, renewing supervisor | `signature` | no |
| 04 | Taking-over certificate (TOC) | Consultant certifies, developer accepts | `signature` | **yes** |
| 04 | Toolbox-talk attendance | Not a signature: `presenter_asserted` attendance (spec 04 R-32). Labourers never sign | none | n/a |
| 05 | Variation assessed to approved (`variation:approve`) | Developer | `signature` | **yes** |
| 05 | IPC certification | Consultant, then developer | `signature` | **yes** |
| 06 | Comparative statement approval (`06.cs_approval`) | Approvers by value | `signature` | **yes** |
| 06 R-53 | Supervisor co-sign of a manual attendance event (R2) | Not a U-14 signature in the spec. Stays an engine decision unless spec 06 adds `signature_required` | none | n/a |
| 07 R-26 | Every financial approval, including tax invoice approval and journal batch approval | Finance manager, approver | `signature` | **yes** |

Boundaries:

- **Scope ends at handover** (L-042 to L-044): R1 login parties use signatures and stamps. A record-only party (an authority NOC, a lab report) has no login, so its stamped paper is an uploaded attachment. The platform never presents it as a platform signature.
- **No guest signatures.** Spec 02 lets external recipients acknowledge through a secure link without a login. A link-based acknowledgement has no verified `sub` (LR-1), so it is a receipt acknowledgement with assurance `link_asserted`, **not** a signature event. Spec 02 is asked to say so (section 11).
- **API keys and devices never sign** (threat model T-08: keys cannot hold approval or signature permissions). **AI never signs** (ADR-0008: the assistant has no approval authority).
- **Delegates sign as themselves.** A delegate signing "acting for" the assignee is recorded with `acting_for_user_id`. The statement says who signed and for whom. A delegate never signs as the delegator.

## 3. Architecture

A platform module `signatures` (`apps/api/src/modules/signatures/`) owns evidence. Other modules never write evidence tables. They use two ports.

| Port | Direction | Owner | Purpose |
| --- | --- | --- | --- |
| `SignableRecordPort` | The signatures module calls the record's module | Each module that has signature points | `load(recordRef, expectedVersion, actor)` returns the canonical snapshot, the attachment manifest, the current version and a `fullyVisibleTo(actor)` flag. `snapshot_schema_version` is part of the result |
| `KeyPort` (a narrowed view of the ADR-0012 key-management port) | The signatures module calls the port | Platform | `sign(keyId, bytes)`, `publicKey(keyId)`, `createKey(purpose)`, `rotate(purpose)`. **`sign` and `publicKey` are not in the port today** (ADR-0011 adds `wrap`, `unwrap`, `rotate` and plans `sign` for later). Section 11 requests them |

**Shared pieces (leader ruling R8).** This module builds no local copy of any of these:

| Job | Shared piece | Use here |
| --- | --- | --- |
| Decisions, steps, delegation | ADR-0014 engine (PR #43) | Signatures bind to engine steps. No parallel approval tables |
| Notifications | ADR-0015 planner (PR #59) | Revocation, stamp revocation and unbound-signature reminders go through the planner. No direct sends |
| Generated documents | ADR-0017 document jobs with `commercialScope` (PR #60) | Signature blocks and stamped renditions (section 5.4, 9.4) |
| Open problems on a record | The `Blockers` port and register (PR #79) | A revoked signature, or a stamp that is `unrendered`, registers a blocker on the record instead of a local flag |
| Record numbers | `NumberingService.allocateNumber` | Not needed: a signature has no human record number. The verification code is derived from the evidence hash |
| Idempotency | The platform store (`docs/api/conventions.md`, PR #71) | Section 11.1. No local idempotency columns |

PRs #43, #59, #60, #71 and #79 were not all readable when this was written. The interfaces above are assumed from the leader's rulings and must be re-checked in the build slices.

Layering follows `docs/ENGINEERING_STANDARDS.md` section 2: the canonicalisation, statement builder and verifier live in a pure package `@pm/signature-core` with no framework, ORM or I/O imports. The NestJS module adapts it to the database, the policy service, the audit writer and the key port. Time and randomness are injected.

```mermaid
sequenceDiagram
    participant U as Signer (web BFF or mobile bearer)
    participant S as signatures module
    participant M as Record module (SignableRecordPort)
    participant K as Keycloak platform realm
    participant P as Policy service
    participant A as Audit writer
    participant E as Approval engine
    participant KP as KeyPort

    U->>S: POST /v1/projects/{projectId}/signatures/challenges (record, If-Match rowVersion, intent code, context)
    S->>P: may this user sign here? (decision permission and signature:create)
    S->>M: load(recordRef, expectedVersion, actor)
    M-->>S: snapshot, attachment manifest, version, fully visible
    S->>S: build statement, compute subject digest, store challenge (5 minute TTL)
    S-->>U: challenge id, subject digest, intent text (EN, AR), requirements
    opt auth_time older than 5 minutes or acr too low
        U->>K: step-up (ADR-0011), same sub
        K-->>U: session with fresh auth_time and acr
    end
    U->>S: POST /v1/projects/{projectId}/signatures (challengeId, mark) with Idempotency-Key
    S->>M: load again, compare version and digest
    S->>S: check challenge, session binding, auth freshness, level, visibility
    S->>KP: sign(evidence digest)
    S->>A: signature.created (same transaction, hash chain)
    S-->>U: 201 signature id, verification code
    U->>E: POST /v1/projects/{projectId}/workflow/steps/{stepId}/decisions (signatureEventId)
    E->>S: bind(signature id, step id, outcome) in the decision transaction
```

## 4. Evidence model

### 4.1 What is signed: the statement

The statement is a JSON document serialised with **RFC 8785 (JSON Canonicalization Scheme)**. Rules that make it reproducible: no floating-point numbers (integers and strings only), strings in Unicode NFC, UUIDs lowercase, instants as RFC 3339 UTC with whole milliseconds and `Z` (the same canonical forms the audit log uses), object keys sorted by JCS, arrays with a defined order. `statement_sha256` is SHA-256 over the JCS bytes.

```json
{
  "v": 1,
  "kind": "signature",
  "level": "basic",
  "tenantId": "0b0c…",
  "projectId": "5f1d…",
  "subject": {
    "recordType": "submittal",
    "recordId": "9a2e…",
    "ref": "SUB-DXB123-0042",
    "version": { "scheme": "rowVersion", "value": 7 },
    "snapshotSchemaVersion": 1,
    "snapshotSha256": "…",
    "attachments": [
      { "documentVersionId": "c4d1…", "sha256": "…", "role": "submittal_file" }
    ]
  },
  "context": {
    "workflowInstanceId": "7e90…",
    "stepId": "d1f3…",
    "cycle": 1,
    "outcome": "approved_with_comments"
  },
  "signer": {
    "userId": "a1b2…",
    "idpIssuer": "https://…/realms/pm",
    "idpSub": "…",
    "organisationId": "33aa…",
    "roleKey": "consultant_resident_engineer",
    "actingForUserId": null,
    "snapshotHmac": "…"
  },
  "intent": {
    "code": "approve_record",
    "version": 1,
    "textEn": "I confirm that I reviewed this record in the version identified above and approve it on behalf of my organisation.",
    "textAr": "أُقِرّ بأنني راجعت هذا السجل بالنسخة المحددة أعلاه وأوافق عليه نيابةً عن جهتي.",
    "localeShown": "en"
  },
  "mark": { "kind": "drawn", "sha256": "…" },
  "signedAt": "2026-12-07T14:03:11.482Z"
}
```

JSON field names are camelCase, matching `@pm/contracts` (leader ruling R1). Database columns are snake_case. For a stamp application the subject is a document version and the statement adds a `stamp` block (section 9.4). A subject derived from a contract record (a **CON** subject, section 4.8) also carries `contractId`.

What each block carries and why:

| Block | Content | Why |
| --- | --- | --- |
| `subject` | The record's canonical snapshot hash, its version, and every attachment's `document_version_id` and SHA-256 | The signer is bound to exactly what existed at signing (R-25). Content-addressed blobs (ADR-0007) make the attachment hashes checkable forever |
| `context` | The engine instance, step, cycle and the outcome being signed | A signature for "approved" cannot be reused for "rejected", or for another step or cycle |
| `signer` | Tenant user id, token `iss` and `sub`, organisation, role key at signing time, acting-for user, and an HMAC of the name snapshot | Identity by `sub` (LR-1). The role is frozen, so a later role change does not rewrite history. The name itself is **not** in the statement (section 4.7) |
| `intent` | The full EN and AR text shown, its code and version, and the language displayed | Article 8(1) asks for intent. The statement is readable on its own in court, with no lookup that could drift |
| `mark` | Kind (`drawn`, `typed`, `none`) and the image hash | Lets a PDF's visual mark be checked as the one captured. Validity never depends on it (section 4.5) |
| `signed_at` | The server clock, UTC | Device time is metadata only (section 4.6) |

**Visible-subject rule.** The snapshot hash covers the complete unmasked record. The server refuses to create a challenge if any field in the snapshot is masked for the signer (S2, S3 or S4 without clearance): `422 SIGNATURE_SUBJECT_NOT_VISIBLE`. Nobody signs a value they cannot see.

**Attachments added later.** The manifest is fixed at signing. Records stay locked against edits after a signature (section 6), but attachments can still be added to many records (L-016). Later additions do not invalidate the signature. Verification lists them as an informational finding `ATTACHMENTS_ADDED_AFTER`. A missing or changed signed attachment is `invalid`.

**Snapshots are stored.** A record row is mutable (`row_version`), so the snapshot bytes are kept in `signed_subject` (section 10), content-addressed and held in the WORM store of ADR-0007. Without the bytes, a later verification could not recompute the digest after the record changed.

### 4.2 Signer identity

- The signer is the tenant `user` row of the verified principal in the active tenant. The principal comes from the validated token (`iss`, `sub`) of the BFF session or the mobile bearer token (ADR-0011 D1, D7). The request body never supplies an identity.
- The user row was linked to that `sub` only by an accepted single-use invitation (LR-1, ADR-0011 D7). There is no auto-linking on email, mobile or a UAE PASS UUID. If the user row is unlinked or suspended, signing fails.
- The role key is the role under which the policy service authorised this action (the step's permission plus `signature:create`), recorded as a key, not a display string.
- `signer.snapshotHmac` is HMAC-SHA-256 over the canonical name snapshot (name EN and AR, job title) under a tenant data key from the key port. It lets an auditor prove "this snapshot is the one that was sealed" without the sealed statement holding a personal value (LR-3). The snapshot itself sits encrypted in `signature_event` (S3), under a per-person data key. PDPL erasure is done by **destroying that person's data key** (crypto-shredding), not by rewriting rows, so the append-only rule, the column HMACs (section 5.2), the statement, the chain and the seal are all untouched and still verify. `signer.snapshotHmac` and the column HMACs use a **tenant** key, which is not shredded, so verification still works after erasure. Counsel confirms (section 13).

### 4.3 Intent statements

Intent texts are versioned constants in `@pm/signature-core` (code `approve_record`, `reject_record`, `certify`, `countersign`, `acknowledge_receipt`, `authorise_permit`, `apply_stamp`, and so on). Each has an EN and an AR text. The wording above is a **draft** and needs legal and Arabic-language review. A test fails if a text changes without a version bump, because a change would alter `statement_sha256` for new signatures only and must be deliberate.

The server builds the text. The client displays it and cannot edit it. The UI shows the text in the user's language, and the statement stores both.

### 4.4 Authentication freshness (decision: N = 5 minutes)

| Item | Decision | Basis |
| --- | --- | --- |
| Freshness window **N** | **5 minutes** between the token `auth_time` and `signed_at` | ADR-0011 D5 proposes a 5-minute step-up window. U-14 requires re-authentication before signing without a number. This is a product default, not a legal value, configurable per template |
| Minimum level | `pm-password` (ACR level 1) by default. `pm-mfa` (level 2) for the **MFA** rows in section 2.3 | U-14 says "password or MFA". Money and contract-final steps get the stronger factor. The ordered ACR list is ADR-0011 D5 |
| Who attests | Only the **platform realm**. `acr`, `amr` and `auth_time` from a tenant-controlled IdP are ignored | Threat model T-43. The step-up runs through the platform realm even for federated users, and the evidence records the issuer class `platform` |
| Same person | Step-up must return the same `sub` as the session (ADR-0011 D1 step 6) | A different person cannot step up another's session |
| Challenge lifetime | 5 minutes, single use | Limits the window between display and commit |
| Mobile | The bearer token's `auth_time` and `acr` are checked the same way. Step-up opens the system browser against the platform realm and returns by deep link | ADR-0011 D8 principal split |

**There is no offline signing in R1.** Recorded in the evidence: `auth_time`, `acr`, the issuer class, the step-up transaction audit reference (`auth.stepup.success`, ADR-0011 audit table) and the session id hash (`sidHash`).

### 4.5 The drawn or typed image is a visual mark only

- `mark.kind` is `drawn` (stroke data rendered to a PNG, at most 100 KB), `typed` (the user's typed name in a fixed script font, stored as text plus the rendered image) or `none`.
- The mark is stored as a content-addressed blob (ADR-0007) of class S3 (a handwritten signature is personal data) with application-level encryption. The statement holds only `kind` and the image SHA-256.
- Verification **ignores** the mark: a signature with a missing mark is valid, and a perfect mark with a failed seal is invalid. The UI says "the drawing is not the proof".
- A user may save a mark to their profile and reuse it. Each signing still goes through the full flow. Reuse is acceptable because the mark proves nothing.

### 4.6 Device, channel and time metadata, by data class

The classes are the spec 01 section 3.5 field classes. "Stored" means a column on `signature_event`.

| Item | Class | Stored as | Notes |
| --- | --- | --- | --- |
| `signed_at` | S0 | `timestamptz` UTC, whole ms, server clock | Authoritative. Server NTP health is a readiness check |
| `device_time` | S1 | `timestamptz`, informational | Never trusted. A skew above 5 minutes is flagged `CLIENT_CLOCK_SKEW` in the evidence summary, not an error |
| Channel | S0 | `web_bff` or `mobile_bearer` | From the principal kind (ADR-0011 D8) |
| App version, client platform class | S0 | text | For support and defect tracing |
| User-agent | S1 | **class only** (browser family, OS family) | The raw string is not stored |
| IP address | S3 | Full address **encrypted** (application-level, ADR-0005), plus a truncated form (IPv4 /24, IPv6 /48) in clear for support | PDPL minimisation. The audit log keeps only an HMAC (`ipHash`, ADR-0011) |
| Client install id | S1 | HMAC under a tenant key | Detects "same phone" without storing a raw device id |
| Session id | S1 | `sidHash`, SHA-256 | Links to ADR-0011 audit events |
| Geolocation | S3 | Encrypted, rounded to 3 decimals (about 110 m), plus the accuracy | **Off by default.** Captured only when the template sets `capture_geo` and the user grants the permission. Spec 01 says "if permitted". Counsel to confirm purpose and notice |
| Signer name and job title snapshot | S3 | Encrypted | Section 4.2 |
| Drawn or typed image | S3 | Blob reference | Section 4.5 |

No S4 data is ever captured. No biometric data is captured: stroke dynamics are discarded after the image is rendered, and the evidence holds the flattened image only.

### 4.7 What the audit log and the events carry

Only identifiers and hashes (LR-3, spec 01 R-37): signature id, `evidence_sha256`, kind, level, record reference, actor ids, `sidHash`, `ipHash`. Never the statement text, the name, the mark or the geolocation. **Audit rows for a CON subject** carry ids, hashes and `contractId` only, with no `recordRef`, no amount and no free text, and the rows themselves are read only through the audit-read permission (`audit_log:view`), never through the signature or record readers. **Verification does not need that permission.** The anchor check (section 5.4, steps 8 and 11) is an internal call to the audit module that returns a **verdict only** (`match`, `mismatch` or `missing`) and exposes no audit row, so a contract-party verifier without `audit_log:view` gets a correct verdict, and `audit_log:view` stays the only route to the rows. Section 7 lists the events.

### 4.8 Commercial scope (L-039, leader ruling R7)

Anything derived from a **CON** record (priced contract content, with `contract_id` and the `contract_party` policy, ADR-0005 Amendment 4, PR #62) is CON. The signature points on variations, IPC certification, comparative statements and finance approvals (section 2.3) have CON subjects. Without these rules, signature rows, snapshots and events would expose the subcontract record to people who cannot read it.

- **Sibling tables, not a shared table.** Signature rows, `signed_subject` snapshots, snapshot blobs, renditions, evidence bundles, events and notifications take the class of the subject record. A CON subject writes to the `con_` sibling tables (`contract_id NOT NULL`, CON restrictive policy), visible to the contract parties only. A GRT subject (a submittal, for example) writes to the `grt_` siblings. Rows of a CON or GRT subject never share a table with WSH rows (section 10, leader rulings R9 and R9-GRT).
- **Visibility goes through the record.** Verify, history, summary, evidence bundle and verify-file all call the subject record's own visibility check first. A caller who cannot see the record gets `404 NOT_FOUND` for a path id (section 7.3). Verify-file never reveals that a hash matches a CON-scoped event to a caller outside the contract.
- **Events.** An event for a CON subject is itself CON. It carries `contractId` and `signatureEventId` and **no `recordRef`**, no amount and no id of a CON row beyond that. It reaches contract-party consumers only. WSH and GRT subjects may carry at most a `hasCost` flag, never an amount.
- **Free text** that could hold a price (a revocation reason note) is stored on the CON row, not on a WSH or GRT row, and never in the audit log.
- **Notifications** for a CON subject go to contract parties only through the ADR-0015 planner and carry no amounts.
- **Renditions** use ADR-0017 `commercialScope`. The rendition of a price-bearing file is price-bearing and contract-scoped (section 9.7).
- **Test:** a consultant who is not a party to the contract sees no history, verdict, bundle, event or notification for a CON-signed record, and gets `404 NOT_FOUND` on the path ids.

## 5. Integrity

### 5.1 Two layers

1. **Server seal.** Each signature is signed by a platform key from the key port, so nobody who can write the database but cannot reach the key can forge or alter one.
2. **Audit anchor.** The `signature.created` audit event carries `evidence_sha256` inside the tenant's hash chain (spec 01 R-12, threat model T-28). Deleting, re-ordering or back-dating a signature then breaks the audit chain, which an independent process verifies.

Neither layer alone is enough. A compromised key could forge a seal, but not a chain entry in the past. A database admin could delete a row, but the audit chain still shows it existed.

### 5.2 Evidence envelope and seal

```text
evidence = JCS({
  "v": 1,
  "statement_sha256": "<hex>",
  "auth": { "auth_time": "…", "acr": "pm-mfa", "issuer_class": "platform",
            "stepup_ref": "<audit event id or null>" },
  "channel_sha256": "<hex of JCS of the S0/S1 channel fields>",
  "columns_hmac": {
    "ip_enc": "<hex>", "ip_trunc": "<hex>", "geo_enc": "<hex or null>",
    "signer_snapshot_enc": "<hex>", "install_id_hmac": "<hex>", "device_time": "<hex>"
  },
  "prev_evidence_sha256": "<hex or null>",
  "seal": { "alg": "ES256", "kid": "<key id>" }
})
evidence_sha256 = SHA-256(evidence)
seal_signature  = KeyPort.sign(kid, "pm.signature.v1" || 0x00 || evidence_sha256)
```

- **Algorithm:** ECDSA P-256 with SHA-256 (`ES256`), the raw 64-byte r-then-s form (spec 01 R-40 already bans the DER form for devices, and the same rule applies here). P-256 is available in AWS KMS, Azure Key Vault and Vault transit, which keeps client production portable (ADR-0012). Ed25519 is not chosen because KMS support is uneven. This is a technical default; a sign-off by the security review can change it before slice S2.
- **Every stored evidence column is covered.** The statement covers what was signed. `auth` and `channel_sha256` cover the authentication and the S0 and S1 channel fields. `columns_hmac` holds an HMAC-SHA-256, under a tenant data key, of the stored bytes of each S3 column (`ip_enc`, `geo_enc`, `signer_snapshot_enc`), of `ip_trunc`, `install_id_hmac` and `device_time`. An HMAC is used instead of a plain hash because `ip_trunc` and `device_time` have too little entropy to hide behind a hash. The HMAC is over the stored (encrypted) bytes, so crypto-shredding for erasure leaves it valid. The column HMAC check runs on the platform. The offline verifier checks the seal over the HMAC values, not the HMACs themselves (it has no tenant key).
- **Domain separation prefix** `pm.signature.v1` prevents a seal from being valid in another context, for example as a session or stamp seal under the same key.
- **Per-record chain.** `prev_evidence_sha256` is the previous signature's `evidence_sha256` **for the same record**, not for the tenant. A global chain would serialise every signature in a tenant. The per-record head is protected by the same row lock the engine already takes on the record. The tenant-wide ordering and non-deletion guarantee comes from the audit chain (layer 2).
- **Key scope:** one seal key per tenant and rotation epoch, created on first use through the key port (purpose `signature.seal`). It is separate from the session key and the per-tenant data keys (threat model T-35: no key reuse across purposes). Cost per tenant is an open question (section 14).

### 5.3 Rotation, retirement and compromise

`signature_key` keeps every public key forever with `status` (`active`, `retired`, `compromised`), `created_at`, `retired_at`, `compromised_at` and the provider reference. Public keys are not secret.

| Event | Effect |
| --- | --- |
| Rotation (scheduled, 12 months by default, product default) | New `active` key. The old key becomes `retired`: it never signs again, and everything it sealed stays verifiable |
| Key destroyed at the provider after retirement | Allowed only because the public key stays in `signature_key`. Verification never needs the provider for old signatures |
| Compromise | The key is marked `compromised` with a `compromised_at` time. Signatures sealed before that time verify as `valid` **only if** the audit anchor check also passes (verdict note `KEY_COMPROMISED_ANCHORED`). Signatures claiming a time after it are `invalid`. All signatures under that key are queued for re-attestation review by a tenant admin |
| Provider unavailable | New signing fails closed with `503 SIGNATURE_KEY_UNAVAILABLE`. Verification of old signatures still works from stored public keys (the seal check needs no provider) |

### 5.4 Verification

`verify(signatureId)` is a pure function over stored evidence plus two lookups (the current document blob hash and the audit chain). Steps run in order and report **every** failing finding, not just the first, so a failure is diagnosable.

| Step | Check | Finding code on failure |
| --- | --- | --- |
| 1 | Re-canonicalise `statement_json` and compare with `statement_sha256` | `STATEMENT_HASH_MISMATCH` |
| 2 | Recompute `evidence_sha256` from the envelope fields, and recompute each column HMAC from the stored bytes | `EVIDENCE_HASH_MISMATCH`, `COLUMN_HMAC_MISMATCH` |
| 3 | Load the public key by `kid`. Verify the seal | `KEY_UNKNOWN`, `SEAL_INVALID` |
| 4 | Check key status against `signed_at` (section 5.3). A status other than `active`, `retired` or `compromised` is a failure | `KEY_COMPROMISED`, `KEY_STATUS_UNKNOWN` |
| 5 | Walk back to the record's first signature from the earlier signatures' stored envelopes: each envelope must hash to the `prev_evidence_sha256` its successor holds, and its own predecessor is read from it, never supplied beside it | `CHAIN_BROKEN` |
| 6 | Load `signed_subject` bytes. Recompute `snapshot_sha256` | `SUBJECT_SNAPSHOT_MISMATCH` |
| 7 | For each attachment, read the blob hash from storage and compare | `ATTACHMENT_HASH_MISMATCH`, informational `ATTACHMENTS_ADDED_AFTER` |
| 8 | Ask the audit module, by an internal call that returns a verdict only (`match`, `mismatch`, `missing`) and no audit row, whether a `signature.created` event with this `evidence_sha256` exists and the chain around it verifies. No `audit_log:view` is needed | `ANCHOR_MISSING`, `ANCHOR_MISMATCH` |
| 9 | Compare the signature's level and ACR with the template minimum as stored in the statement context | `LEVEL_BELOW_REQUIRED` |
| 10 | Derive status: revocation rows, supersession (section 6) | none (verdict) |
| 11 | For a rendition (stamp or PDF block): compare the stored rendition hash with the blob, and ask the audit module (same verdict-only internal call) whether a matching `stamp.rendition_recorded` or `signature.rendition_recorded` event exists | `RENDITION_MISMATCH`, `RENDITION_ANCHOR_MISSING` |

**Verdicts:** `valid`, `superseded` (valid for its version, and a newer version exists), `revoked`, `invalid` (any integrity finding) and `indeterminate` (no integrity finding, but a step did not run: a dependency could not be read, for example storage is down, or the caller cannot perform it, as offline). A step that did not run never counts towards `valid`, and skipped steps are named in an informational `STEP_NOT_CHECKED` finding. The result also carries `findings[]`, the key id, the verification time and the verifier version.

**Verify an uploaded file.** `POST /v1/projects/{projectId}/signatures/verify-file` takes a file and returns whether its SHA-256 equals any recorded source or rendition hash of any signature or stamp event the caller may see. This is how a person checks a printed or emailed PDF.

**Offline verification.** `GET /v1/projects/{projectId}/signatures/{signatureId}/evidence-bundle` returns the statement, envelope, seal, the envelopes of the earlier signatures on the record (the chain links), public keys and the audit anchor **verdict and hashes** as one JSON file. The bundle carries no audit row and, for any subject, no `recordRef`. A small open command-line verifier in `@pm/signature-core` checks a bundle with no platform access. It checks integrity, the chain and the seal, but not the live revocation status, the stored columns, the snapshot, the attachments, the renditions or the audit anchor, so the best offline verdict is `indeterminate`.

**Placement on generated PDFs (ADR-0017).** ADR-0017 was written in parallel and could not be read. This design assumes its interface and lists what it must provide (section 11):

- The signature block is a **derived rendition** of the record's PDF. It never alters a stored original. Each rendition has its own SHA-256 recorded by the pipeline (LR-4), linked in `signature_rendition` and **anchored** by an audited `signature.rendition_recorded` event (`stamp.rendition_recorded` for a stamp) that carries `renditionSha256`. The rendition hash is **not** inside the statement, because the rendition is produced after signing.
- Each block shows: signer name and job title (resolved at render time from the business tables), organisation, role, intent text in the document language, `signed_at` in UTC and in Gulf Standard Time (UTC+4), the level wording from section 2.2, the visual mark if any, and a **verification code** (the first 12 hex characters of `evidence_sha256` in groups of four, plus the signature id).
- The PDF carries a machine-readable copy of the signature id and `evidence_sha256` (XMP metadata and a QR code). The QR opens the verification page after sign-in only (the owner ruled there is no anonymous page for drawings, ADR-0010, and the same posture applies). A third party without access uses the evidence bundle or asks the tenant.
- A rendition of a superseded or revoked signature carries a visible band ("Superseded by revision X", "Revoked on date"), generated at download time, never edited into stored files (same mechanism as document-control watermarks).

## 6. Immutability, revocation and supersession

**Rule: a signed record cannot be edited, only superseded by a new version.**

- **Edit lock.** When a signature is bound to a record version, the record module locks that version (state-based, enforced in the module's domain layer and by a database trigger on the signed fields). Changes happen through a new cycle or revision (engine resubmission, a new `document_version`, an amendment record), which creates new snapshots and needs new signatures.
- **Reconciling spec 01 R-25 and AC-26.** Those say editing after signature "invalidates the signature". This design keeps the signature `valid` for the version it signed and shows the **current** version as "no valid signature". The two readings agree on the outcome (a new signature is required) and differ on what happens to old evidence: it is never destroyed. A spec edit is requested (section 11).
- **Supersession.** A new signature on a later version for the same step or role records `supersedes_signature_id`. The old signature's status becomes `superseded`. It stays verifiable and visible in the history.
- **Withdrawal before use.** A signature captured but not yet consumed by a decision (the commit succeeded, the engine call failed or was abandoned) is `unbound`. The signer may withdraw it, and it expires 30 minutes after creation (product default). An unbound signature cannot be bound later.
- **Revocation** is an append-only `signature_revocation` row, itself sealed with the same mechanism, never an update or delete. A reason code is required (`signed_in_error`, `account_compromised`, `authority_withdrawn`, `fraud_suspected`, `other` with free text kept out of the audit log).
  - Who: `signature:revoke` (requested permission, held by tenant admin and project manager roles, project scoped). A user may not revoke their own bound signature. For templates marked financial or contract-relevant, revocation needs a second distinct person (maker-checker data, as in ADR-0014).
  - Effect: the event `signature.revoked` tells the owning module. The module decides the business consequence. The recommended consequence is to reopen the workflow step through an engine action (ADR-0014 has recall only before the first decision, so a **reopen** action is requested). Until that exists, a revoked signature on a closed record shows a blocking banner and the module cannot start a payment or handover on it.
- **A signer's mistake** is fixed by a new version and a new signature. Revocation is for evidence problems, not for editing business content.

## 7. Events, audit actions and error codes

### 7.1 Audit actions (identifiers and hashes only)

`signature.challenge_created`, `signature.created`, `signature.rejected` (with the problem code), `signature.bound`, `signature.withdrawn`, `signature.revoked`, `signature.verification_failed`, `stamp.created`, `stamp.version_added`, `stamp.revoked`, `stamp.signatory_added`, `stamp.signatory_removed`, `stamp.applied`, `signature.rendition_recorded`, `stamp.rendition_recorded`. `signature.created` and `stamp.applied` carry `evidence_sha256`. The two `*.rendition_recorded` actions carry `signatureEventId` and `renditionSha256`, and there is at most one per signature event and rendition kind (a unique index on `signature_rendition`). Every action is written through the audit module in the same transaction as the business write, and a failed audit write fails the action (ADR-0014 Q-10).

### 7.2 Domain events (thin, by E-id)

Spec 01 section 10.1 has no signature events. The IDs below are **requested**. The leader assigns the real E-numbers. Payloads are identifiers and facts, never evidence content. Field names are camelCase (R1). Events for a CON subject follow section 4.8.

| Requested ID | Event | Trigger | Payload | Release |
| --- | --- | --- | --- | --- |
| E-REQ-1 | `signature.created` | A signature or acknowledgement is sealed | `signatureEventId`, `kind`, `level`, `recordRef` (not for a CON subject), `signerUserId`, `workflowStepId?`, `contractId?` | R1 |
| E-REQ-2 | `signature.revoked` | A revocation is sealed | `signatureEventId`, `recordRef` (not for a CON subject), `reasonCode`, `revokedBy`, `contractId?` | R1 |
| E-REQ-3 | `stamp.applied` | A stamp application is sealed | `signatureEventId`, `stampVersionId`, `documentVersionId`, `reviewStep`, `appliedBy`, `contractId?` | R1 |
| E-REQ-4 | `stamp.revoked` | A stamp or stamp version is revoked | `stampId`, `stampVersionId?`, `reason`, `effectiveFrom` | R1 |

No webhook alias in R1.

### 7.3 Problem codes (RFC 9457, to add to `PROBLEM_CODES` with their status in the same change as the code that uses them)

| Code | HTTP | Meaning |
| --- | --- | --- |
| `STEP_UP_REQUIRED` | 401 | Authentication older than N or below the minimum ACR. The one exception to "auth failures use `UNAUTHORIZED`", because the client must start a stronger login. The response carries a `WWW-Authenticate` header in the style of RFC 9470 (OAuth 2.0 Step Up Authentication Challenge): `Bearer error="insufficient_user_authentication", acr_values="pm-mfa", max_age="300"`. The citation was checked against the RFC text. The browser BFF turns it into the ADR-0011 step-up redirect |
| `STALE_VERSION` | 409 | The record `rowVersion` or the snapshot digest at commit differs from the challenge, or `If-Match` does not match. Existing platform code. Replaces any signature-specific "subject changed" code |
| `STEP_NOT_OPEN` | 409 | Existing engine code: the step is not open when the decision binds |
| `IDEMPOTENCY_IN_PROGRESS` | 409 | Existing platform code (R6) |
| `IDEMPOTENCY_KEY_REUSED` | 422 | Existing platform code (R6): same key, different method, route or body |
| `REFERENCE_INVALID` | 422 | A body id (record, document version, stamp version) is missing or hidden from the caller |
| `NOT_FOUND` | 404 | A path id (project, signature, stamp) is missing or hidden. There are no `SIGNATURE_NOT_FOUND` variants |
| `SIGNATURE_CHALLENGE_EXPIRED` | 422 | Challenge older than 5 minutes |
| `SIGNATURE_CHALLENGE_USED` | 422 | Challenge already consumed. The same request with the same idempotency key replays the stored 2xx instead |
| `SIGNATURE_SUBJECT_NOT_VISIBLE` | 422 | A field in the snapshot is masked for the signer |
| `SIGNATURE_LEVEL_INSUFFICIENT` | 422 | The template needs a higher level than `basic` |
| `SIGNATURE_NOT_BOUND_TO_STEP` | 422 | The decision names a signature for another step, outcome, signer or record version |
| `SIGNATURE_ALREADY_REVOKED` | 422 | Revocation of a revoked signature |
| `SIGNATURE_KEY_UNAVAILABLE` | 503 | The key port cannot sign. Nothing is recorded |
| `STAMP_NOT_CONFIGURED` | 422 | Stamping is required and the organisation has no active stamp. **This design owns and defines the code.** The document-control design uses it and does not redefine it |
| `STAMP_NOT_ACTIVE` | 422 | The stamp or its version is revoked or outside its validity |
| `STAMP_SIGNATORY_NOT_AUTHORISED` | 403 | The user is not an active authorised signatory of that stamp. Authorisation failures are `403 FORBIDDEN`-family |

By the leader's rule R3, `409` is used only for the concurrent-change family (`STALE_VERSION`, `STEP_NOT_OPEN`, `IDEMPOTENCY_IN_PROGRESS`). Every other business rule is `422` with its own stable code. There is no generic `CONFLICT`, `BUSINESS_RULE_VIOLATION` or `POLICY_DENIED`.

Permission failures use the existing `FORBIDDEN`.

## 8. Upgrade path to UAE PASS (R4) without changing stored evidence

Principle: **R4 adds rows. It never rewrites R1 columns.** The basic evidence stays as the platform's record of intent and authentication. A UAE PASS signature is added as a second, stronger piece of evidence on the same event.

1. **Same statement, new proof.** The signing flow starts as in section 3: challenge, step-up, intent, basic evidence. For a `level_min` of `advanced` or `qualified` the template then requires an **external signature** before the decision can be bound.
2. **External signature table.** `external_signature` (section 10) holds one row per provider signature: `provider` (`uaepass`), the artifact blob (the signed PDF), its SHA-256, the claimed level, the provider's account level attribute (`userType`: SOP2 or SOP3), the certificate serial, the validation report blob, and the verification time. It references `signature_event_id`. **Nothing in `signature_event` changes.**
3. **What UAE PASS signs.** A signed PDF rendition of the record (the one with the signature block of section 5.4). That research marks the artifact format (PAdES, CAdES or XAdES) and key custody as **UNVERIFIED** (`docs/research/uae-pass.md` section 4.2). The R2 staging spike settles them before R4 build. Hash signing, if confirmed, would let UAE PASS sign `statement_sha256` directly.
4. **Same person.** The signer must be the user whose linked `sub` is the one authenticated at UAE PASS. The UAE PASS identity is attached to the Keycloak identity by brokering. Linking still happens only by accepted invitation (LR-1). `Idn`, UUID, email and mobile are never matching keys (research section 3.2). Step-up for UAE PASS adds ACR levels to the ordered list of ADR-0011 D5 (for example `pm-uaepass-sop2`, `pm-uaepass-sop3`, mapped by the platform realm). They are attested by the platform realm, never by a tenant IdP (T-43).
5. **Effective level.** `level_effective` is derived at read time as the highest level among the basic evidence and every `external_signature` that passes its own verification. Verification of an external signature (certificate chain, revocation status, long-term validation) is an R4 slice.
6. **Do not rely on UAE PASS alone** as approval evidence until counsel confirms the sector rules (research section 5.5). The basic evidence is kept even when a stronger signature exists.
7. **Signing tokens** stay server-side (research section 5.2).
8. **Offline.** Nothing here needs the provider for old evidence: R1 verification is independent of UAE PASS.

## 9. Organisation stamp (L-041)

A **stamp** is a controlled image of an organisation plus the list of people allowed to apply it. Applying it records who, when, which file hash and which review step, and produces a generated rendition. The stored original is never modified.

### 9.1 What a basic stamp is and is not

- It **is**: an organisation-controlled visual mark, applied by an authorised, freshly authenticated person, with sealed evidence that this person applied this stamp to this exact file version at this time.
- It is **not** a qualified electronic signature, not an advanced one, and **not** an electronic seal under the Decree-Law (**UNVERIFIED** reading, section 2.2). It does not make the stamped document a certified or notarised copy.
- The stamp image is copyable. Like the signature mark, the image proves nothing. The sealed event and the hash comparisons are the proof.
- The path to stronger evidence is section 8 plus the UAE PASS eSeal pages that the research marks UNVERIFIED (`docs/research/uae-pass.md` section 1.4).

### 9.2 Objects

| Object | Meaning | Class |
| --- | --- | --- |
| `org_stamp` | One stamp per organisation and purpose. Fields: owning organisation, name, purpose (`submission`, `review`), status (`draft`, `active`, `revoked`), placement defaults (page, anchor, size, margin), valid from and to | TEN-ORG (tenant predicate plus `owner_org_id = app.party_org_id`). Requested registry addition, section 11 |
| `org_stamp_version` | An immutable version: the image blob and its SHA-256, text lines in EN and AR (organisation name, licence number if shown), placement, `created_by`, `created_at`, status (`current`, `retired`, `revoked`). `stamp_definition_ref` in the document-control design is this row's id | TEN-ORG, append-only |
| `org_stamp_signatory` | Authorised people for the stamp: user, role label, `authorised_by`, `valid_from`, `valid_to`, status | TEN-ORG, status changes append a new row |
| `stamp_application` | A `signature_event` with `kind = stamp_application` plus a detail row (section 10) | Follows its signature event: WSH, `grt_` or `con_` form (section 10) |

### 9.3 Lifecycle

| Action | Who | Rules |
| --- | --- | --- |
| Create | `stamp:manage` in the owning organisation | New stamp starts `draft`. The first version needs the image (**PNG only**, no SVG, at most 500 KB, scanned like any upload), and the EN and AR lines. Audit `stamp.created` |
| Authorise a signatory | `stamp:manage` | The user must be an active member of the owning organisation (membership, spec 01 section 4.2). A different admin than the user. Audit `stamp.signatory_added` |
| Activate | `stamp:manage`, with step-up | A stamp needs at least one signatory to activate. Audit |
| **Rotate** | `stamp:manage`, with step-up | Adds a new version. The old version becomes `retired` and stops being offered. Past applications stay valid. Audit `stamp.version_added` |
| **Revoke** a version or the whole stamp | `stamp:revoke` (stamp-admin plus a second person for the whole stamp) | Reason: `retired`, `replaced`, `compromised`. `effective_from` defaults to now. For `compromised`, an earlier `effective_from` may be set, and any application after that time verifies as `invalid` (finding `STAMP_REVOKED_AT_APPLICATION`). Revocation is an appended row, never a delete. Audit `stamp.revoked` and event E-REQ-4 |
| Remove a signatory | `stamp:manage` | `valid_to` set. Past applications unaffected. If a person leaves, their account suspension also blocks application (the policy check needs an active membership) |

Only the organisation's own admins manage its stamp. A host-tenant admin of another organisation cannot see or change it (PRV-style isolation). The platform never copies a stamp between organisations.

### 9.4 Applying a stamp

The flow is the signature flow of section 3 with `kind = stamp_application`.

1. The document module calls the signatures module with: the document version to stamp, the record and the review step (`submission` or the step id), the stamp version. The challenge snapshot is **the file**, not the record: the subject is `{document_version_id, source_sha256, revision, review_step}`.
2. Checks (all server side): the stamp and version are active and inside their validity; the caller is an active authorised signatory of the stamp; the caller holds `stamp:apply` in the owning organisation; the document version belongs to a record the caller may act on; the file hash read from storage equals the hash in the challenge; step-up is fresh (section 4.4).
3. Commit seals the event. The statement adds a `stamp` block: `stampId`, `stampVersionId`, `imageSha256`, `reviewStep`, `documentVersionId`, `sourceSha256`.
4. The document pipeline then renders the stamped PDF as a derived rendition (ADR-0007, ADR-0017) and the signatures module records `signature_rendition` (`rendition_document_version_id`, `rendition_sha256`) and writes the audited event `stamp.rendition_recorded` carrying `renditionSha256` (unique per `signature_event_id`, so a second rendition cannot replace the first silently). The rendition embeds the signature id and `evidence_sha256` in XMP metadata and prints the verification code beside the stamp.
5. If rendering fails, the sealed event remains and is marked `unrendered`. The retry is idempotent on `signature_event_id`. A workflow step must not consume an unrendered stamp.
6. Only `application/pdf` files can be stamped in R1. Other types are rejected by the calling module, as in the document-control design.

The document-control design stores its own row (`submittal_stamp_events`) with `source_sha256` and `stamped_sha256` and a `signature_event_id`. That row is a **projection** for its queries. The signatures tables are the evidence. Both must agree, and a verification step compares them.

### 9.5 Detecting a stamp applied to a different file version

| Check | Detects |
| --- | --- |
| The statement contains `document_version_id` and `source_sha256`. Verification reads the blob hash of that document version and compares | The file behind the version was swapped (blobs are content-addressed and the WORM store blocks it, but the check is independent) |
| `signature_rendition.rendition_sha256` is compared with the blob | A rendition replaced after stamping |
| Verify-file (section 5.4) hashes an uploaded PDF and searches source and rendition hashes | An emailed or printed copy that is not a recorded rendition, or a stamp image pasted onto another file |
| The PDF's embedded signature id points to an event whose `source_sha256` differs from the file the viewer believes was stamped | A genuine stamp re-used on a different document or revision: the document-control view compares the embedded id with the revision it is shown for |
| The audit anchors (`stamp.applied` with `evidence_sha256`, and `stamp.rendition_recorded` with `renditionSha256`) | Deleted or re-dated stamp rows, or a swapped rendition record |
| Resubmission | A new revision has a new `document_version_id` and a new hash, so it needs a new application. An old stamp never covers it |

The audit report "stamp applications for this record" lists each application with its verdict, so an auditor sees a mismatch without running anything.

### 9.6 Scope

Where in the review chain stamps are applied is decided by `docs/design/02-document-control.md`. This design supplies the object, the lifecycle, the application and the verification. R1 login parties (developer, PMC, PQS, consultants, design sub-consultants, enabling and main contractors, nominated and domestic subcontractors) can hold stamps. A record-only party's stamped document is an uploaded attachment (L-042 to L-044), never a platform stamp.

### 9.7 Forwarding stamp (leader ruling on question Q-12 of PR #69)

The main contractor applies **its own** `review`-purpose organisation stamp when it forwards a subcontractor's file at the `contractor_review` step, on the forwarded file's `document_version_id`. Rules:

- It is recorded as the **main contractor's** application, with its own `signature_event`, its own signatory check and its own rendition. It is never recorded as the subcontractor's application.
- The consultant then sees **both** stamps, each with its own verdict and rendition.
- The subcontractor's stamped rendition is not replaced or edited. The forwarding stamp is a separate derived rendition of the same source file.
- The stamped rendition of a price-bearing file is itself price-bearing and contract-scoped (section 4.8, ADR-0017 `commercialScope`).

### 9.8 Review-code stamp (L-052, U-47)

The owner's sign-off puts the consultant's review stamp in R1. A review-code stamp is the **same object** as the forwarding stamp of section 9.7: a `review`-purpose `org_stamp` of the reviewing organisation, applied by one of its signatories, with its own `signature_event` and rendition. Nothing new is added to section 9.2. What differs is the content and the step:

- The statement's `stamp` block (section 9.4 step 3) adds `outcomeSemantic` and `outcomeLetter`, so the sealed evidence binds the code, the reviewer, the file hash and the step. The rendition shows the letter and label, the reviewer's name, the organisation's name and the date from the server time of the application.
- It is applied with the **same checks** as any stamp (section 9.4 step 2): an active stamp and version, an active signatory, `stamp:apply`, a fresh step-up and a matching file hash. With no active `review` stamp the code is `STAMP_NOT_CONFIGURED`, the same code as for the company stamp.
- The source is the rendition the reviewer reviewed, so the new rendition carries the earlier stamps. A new file version always needs a new application (section 9.5).
- Document control binds the application to the decision: the stamp is applied first, and the engine decision carries its `signatureEventId` (`docs/design/02-document-control.md` section 2.4.4a). The engine binds the signature in the decision transaction (slice S5). A stamp applied and never used by a decision stays unbound and invisible to the next organisation, and it expires as any unbound signature does.
- **Maximum age.** Document control refuses a decision whose stamp is older than the unbound-signature lifetime (30 minutes, section 6), because the rendition prints the date the stamp was applied. An older stamp is refused with `REVIEW_STAMP_REQUIRED` and the reviewer applies a new one.
- **Retention.** The retention job deletes the unconsumed stamp renditions after that lifetime. The sealed event stays and is `unbound`.
- **Binding.** The stamp binds the step, the outcome and the decider. A reassignment or delegation after stamping needs a new stamp.
- A price-bearing file's review stamp is price-bearing and contract-scoped (section 9.7, last bullet).

Tests: apply with the wrong code for the decision and expect `REVIEW_STAMP_CODE_MISMATCH` from document control, apply as a non-signatory and expect 403, apply with no active stamp and expect `STAMP_NOT_CONFIGURED`, and mutate `outcomeLetter` in the stored statement and expect verification to flag it.

All tables carry the common envelope fields where they make sense (`id`, `tenant_id`, `created_at`). All use `ENABLE` and `FORCE ROW LEVEL SECURITY` with the tenant predicate `tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid` (ADR-0005, document-control design section 2). Classes: TEN, WSH, GRT, PRV are as in that design, and CON is the contract-scoped class of ADR-0005 Amendment 4 (WSH predicate plus `contract_party` membership). **One class per table (leader ruling R9).** A row derived from a CON record never sits in a mixed table with a nullable `contract_id` and a conditional policy, because policies contain no `OR`. **Leader ruling R9-GRT** applies the same rule to grants: a row derived from a GRT record lives in a GRT table carrying the parent's grant policy, and one table never mixes WSH-subject and GRT-subject rows. Every evidence table below therefore has **three** forms: a base table (class WSH, for subjects that are WSH records, no `contract_id` column at all), a `grt_` sibling (class GRT, for subjects that are GRT records such as submittals, with the parent record's grant policy) and a `con_` sibling (class CON, `contract_id NOT NULL`, the CON restrictive policy). The write path picks the table from the subject record's class (section 4.8). **TEN-ORG** is a requested addition: TEN plus `owner_org_id = app.party_org_id`. Both TEN-ORG and `app.party_org_id` are requests to ADR-0005 and to the registry of the RLS fitness test (section 11.3). No table here is exempt from RLS. `signature_key` is tenant-scoped, unlike the session key table.

Evidence tables are **append-only**: the application role has `INSERT` and `SELECT` only, plus triggers that block `UPDATE`, `DELETE` and `TRUNCATE` for every role, the same pattern as the audit log. State that changes over time (binding, status) lives in separate append-only rows or in a small mutable table that holds no evidence.

| Table | Class | Mutability | Key columns |
| --- | --- | --- | --- |
| `signature_challenge` | WSH, with `grt_` (GRT) and `con_` (CON) siblings | Mutable (`consumed_at`). Not evidence. Rows older than 7 days are purged | `id`, `tenant_id`, `project_id`, `user_id`, `sid_hash`, `record_type`, `record_id`, `expected_version`, `subject_sha256`, `context` (jsonb), `intent_code`, `intent_version`, `nonce_hash`, `expires_at`, `consumed_at`, `consumed_by_event_id` |
| `signed_subject` | WSH, with `grt_` (GRT) and `con_` (CON) siblings | Append-only | `id`, `record_type`, `record_id`, `record_version`, `snapshot_schema_version`, `snapshot_blob_id`, `snapshot_sha256`, `attachment_manifest` (jsonb, ids and hashes) |
| `signature_event` | WSH, with `grt_` (GRT) and `con_` (CON) siblings | Append-only | `id`, `tenant_id`, `project_id`, `kind` (`signature`, `acknowledgement`, `stamp_application`), `level`, `subject_id`, `record_type`, `record_id`, `signer_user_id`, `signer_org_id`, `role_key`, `acting_for_user_id`, `idp_issuer`, `idp_sub`, `intent_code`, `intent_version`, `statement_json` (bytea, JCS bytes), `statement_sha256`, `signed_at`, `auth_time`, `acr`, `issuer_class`, `stepup_ref`, `channel`, `app_version`, `ua_class`, `ip_trunc`, `ip_enc`, `install_id_hmac`, `sid_hash`, `device_time`, `geo_enc`, `signer_snapshot_enc`, `mark_kind`, `mark_blob_id`, `mark_sha256`, `prev_evidence_sha256`, `evidence_sha256`, `seal_kid`, `seal_signature`, `challenge_id`, `columns_hmac` (jsonb) |
| `signature_binding` | WSH, with `grt_` (GRT) and `con_` (CON) siblings | Append-only | `signature_event_id`, `record_type`, `record_id`, `workflow_step_id`, `workflow_decision_id`, `bound_at`. Unique on `(tenant_id, signature_event_id)` (one use) |
| `signature_supersession` | WSH, with `grt_` (GRT) and `con_` (CON) siblings | Append-only | `signature_event_id`, `record_type`, `record_id`, `superseded_by_event_id`, `at` |
| `signature_revocation` | WSH, with `grt_` (GRT) and `con_` (CON) siblings | Append-only, sealed | `id`, `signature_event_id`, `record_type`, `record_id`, `reason_code`, `revoked_by`, `second_approver_id?`, `revoked_at`, `evidence_sha256`, `seal_kid`, `seal_signature` |
| `signature_rendition` | WSH, with `grt_` (GRT) and `con_` (CON) siblings | Append-only | `signature_event_id`, `record_type`, `record_id`, `rendition_kind` (`stamp`, `signature_block`), `rendition_document_version_id`, `rendition_sha256`, `created_at`. Unique on `(tenant_id, signature_event_id, rendition_kind)` |
| `signature_key` | TEN | Append-only plus status rows | `kid`, `tenant_id`, `alg`, `public_key`, `purpose`, `status`, `created_at`, `retired_at`, `compromised_at`, `provider_ref` |
| `org_stamp`, `org_stamp_version`, `org_stamp_signatory` | TEN-ORG | Append-only | As in section 9.2 |
| `stamp_application_detail` | WSH, with `grt_` (GRT) and `con_` (CON) siblings | Append-only | `signature_event_id`, `record_type`, `record_id`, `stamp_id`, `stamp_version_id`, `document_version_id`, `source_sha256`, `review_step` |
| `external_signature` (R4) | WSH, with `grt_` (GRT) and `con_` (CON) siblings | Append-only | `signature_event_id`, `record_type`, `record_id`, `provider`, `artifact_blob_id`, `artifact_sha256`, `claimed_level`, `provider_user_level`, `cert_serial`, `validation_report_blob_id`, `verified_at` |

**The `grt_` siblings.** Each evidence table has a GRT sibling with the same columns as the base table: `grt_signature_challenge`, `grt_signed_subject`, `grt_signature_event`, `grt_signature_binding`, `grt_signature_supersession`, `grt_signature_revocation`, `grt_signature_rendition`, `grt_stamp_application_detail` and (R4) `grt_external_signature`. Their policy is the WSH predicate plus the parent record's grant (`EXISTS` on `record_party_grant` for `app.party_org_id`, the document-control design's GRT class, registered as a child of the subject's `record_type`). A subject is GRT when its record family is GRT (submittals and their children, drawing revisions, transmittals and letters). A stamp application on a file takes the class of the record the file belongs to.

**Denormalised parent columns (grt_ children).** `signature_event` carries `record_type` and `record_id` (the subject record). Every `grt_` child table (`grt_signature_binding`, `grt_signature_supersession`, `grt_signature_revocation`, `grt_signature_rendition`, `grt_stamp_application_detail` and `grt_external_signature`) also carries its own `record_type` and `record_id`, so the grant policy is a direct `EXISTS` on `record_party_grant` and the D-2 registry can name the parent column. A `CHECK` through a trigger (a table `CHECK` cannot read another table) fails the insert when a child's `record_type` and `record_id` differ from those of the `signature_event` it points to. The `con_` children carry the same two columns and the same trigger. A fitness test fails if a `grt_` child lacks the columns or the trigger.

**The `con_` siblings.** The following tables each have a CON sibling with the same columns plus `contract_id uuid NOT NULL`: `con_signature_challenge`, `con_signed_subject`, `con_signature_event`, `con_signature_binding`, `con_signature_supersession`, `con_signature_revocation`, `con_signature_rendition`, `con_stamp_application_detail` and (R4) `con_external_signature`. Rules:

- **No cross-class ids.** A signature id of a CON subject never appears in a WSH table, in a foreign key, an index, an event, a log line or an audit payload outside CON. The engine decision for a CON subject must therefore keep its `signatureEventId` in a CON row (requested of ADR-0014, section 11.3). This design never needs a `con_` id in a base table.
- **The chain runs per table.** `prev_evidence_sha256` links rows inside one table. A record has one subject class, so all of its signatures are in one table and its chain is not split. The unique chain index exists on every form.
- **Readers.** Verify, history, summary and the evidence bundle read through `security_invoker` views, `signature_event_all` and the matching views for the other tables, each a `UNION ALL` of the base table and its `grt_` and `con_` siblings. A `security_invoker` view applies the caller's row-level security to every branch, so a caller without the parent grant sees no `grt_` row and a caller who is not a contract party sees no `con_` row. The views expose the common columns only. The writer never uses a view.
- **Policies** on a `con_` table are the tenant predicate, the WSH predicate and the `contract_party` membership predicate, as separate restrictive policies. None has an `OR`.
- **RLS fitness test.** Fails the build if any signature or stamp table (a) has a nullable `contract_id`, (b) has a `contract_id` column but no CON restrictive policy, (c) is a base or `grt_` table with a `contract_id` column, or (d) is a `grt_` table without the parent grant policy.
- **GRT subjects.** Rows for a GRT subject are in the `grt_` tables and never in a WSH table (R9-GRT). The document-control design's registry feature (its item D-2, child-of-record policy) is a dependency of slice S3.

**Idempotency** is the platform store (R6, `docs/api/conventions.md`), so there are no idempotency columns here. Its scope is `(tenant_id, user_id, key)` with the tenant-scoped user from the session. Only `2xx` responses are stored and replayed, every `4xx` is evaluated again, and the order is authenticate, authorise, replay lookup, then state checks. A concurrent duplicate waits on the unique index under a bounded `lock_timeout`, then gets `409 IDEMPOTENCY_IN_PROGRESS` with `Retry-After`. The challenge is single-use independently of the idempotency key: `(tenant_id, challenge_id)` is unique on `signature_event`.

**Indexes and constraints:** unique `(tenant_id, record_type, record_id, evidence_sha256)`; unique `(tenant_id, record_type, record_id, prev_evidence_sha256)` created with `NULLS NOT DISTINCT` (on each form), so a record has exactly one first signature and two concurrent signatures cannot both extend the same head; `CHECK` that `level` and `kind` are in their allowed sets; foreign keys within the tenant only.

**Retention:** the same as the record's retention class (product default 10 years after project closure, tenant override, spec 01 section 7; **a product default, not a statement of law**). A legal hold on the record holds the evidence. Evidence is never purged by a user action.

**Encrypted columns** (`ip_enc`, `geo_enc`, `signer_snapshot_enc`) use application-level encryption with per-person data keys under the tenant key (ADR-0005), which makes erasure by key destruction possible. **The development key adapter refuses to start under the production deployment profile**, as the demo persona does (a startup check, with a test). Viewing is logged for S3 fields. The logger redacts them. They are never bound to child loggers (Engineering Standards section 5).

## 11. API, permissions, and requests to other documents

### 11.1 API

All endpoints are tenant-scoped, return RFC 9457 problems, and accept or require `Idempotency-Key` where noted. The browser uses the cookie session with CSRF protection (ADR-0011). Mobile uses a bearer token. API keys are refused. Contracts live in `packages/contracts` and the types derive from the Zod schemas.

| Method and path | Purpose | Permission |
| --- | --- | --- |
| `POST /v1/projects/{projectId}/signatures/challenges` | Create a challenge. Body: `recordType`, `recordId` (or `documentVersionId` for a stamp), `intentCode`, `context`, optional `stampVersionId`. The record `rowVersion` goes in `If-Match`, never in the body. A missing or hidden body id gives `422 REFERENCE_INVALID`. Returns the subject digest, the intent text and the requirements | The step's decision permission **and** `signature:create` |
| `POST /v1/projects/{projectId}/signatures` | Commit (`challengeId`, `mark`). `Idempotency-Key` required. Creates the sealed event and the `signature.created` audit event | Same, plus a fresh step-up |
| `POST /v1/projects/{projectId}/workflow/steps/{stepId}/decisions` | The ER-8 engine route (R5). Carries `signatureEventId`. The engine calls `bind` in the same transaction | The step's permission |
| `POST /v1/projects/{projectId}/signatures/{signatureId}/withdraw` | Withdraw an unbound signature | The signer |
| `GET /v1/projects/{projectId}/records/{recordType}/{recordId}/signatures` | History with status and verdict summary | Whoever can view the record (section 4.8) |
| `GET /v1/projects/{projectId}/signatures/{signatureId}` | Evidence summary. S3 values are masked unless the caller may view them. Responses carry `rowVersion` and an ETag | Whoever can view the record |
| `POST /v1/projects/{projectId}/signatures/{signatureId}/verify` | Run verification. Returns the verdict and findings | `signature:verify`, and the record's own visibility |
| `POST /v1/projects/{projectId}/signatures/verify-file` | Verify an uploaded file against recorded hashes | `signature:verify`, and the record's own visibility for each match |
| `GET /v1/projects/{projectId}/signatures/{signatureId}/evidence-bundle` | Offline bundle | `signature:verify`, and the record's own visibility |
| `POST /v1/projects/{projectId}/signatures/{signatureId}/revoke` | Revoke (reason, second approver where required) | `signature:revoke` |
| `GET, POST /v1/org-stamps`, `POST /v1/org-stamps/{stampId}/versions`, `POST /v1/org-stamps/{stampId}/revoke`, `POST /v1/org-stamps/{stampId}/signatories`, `DELETE /v1/org-stamps/{stampId}/signatories/{userId}` | Stamp lifecycle. Organisation level, not project level (a stamp belongs to an organisation) | `stamp:view`, `stamp:manage`, `stamp:revoke` |
| Stamp application | Uses the challenge and commit routes above with `kind = stamp_application` | `stamp:apply` plus the record's own action |

All project-owned routes sit under `/v1/projects/{projectId}/` (R5). Optimistic concurrency uses the `row_version` column through `If-Match`, and a mismatch is `409 STALE_VERSION` (R2). A missing or hidden path id is `404 NOT_FOUND` (R4).

Rate limits: challenge creation 10 per user per minute, commits 5 per user per minute (a signing flow is human-paced), verification 30 per user per minute. Every endpoint has at least one audit event.

### 11.2 Permissions (exact strings from spec 01 section 3.3)

> **Landed in P-CAT.** Every request below was decided in the permission catalogue PR (branch `claude/p3-permission-catalogue`, spec 01 sections 3.3 to 3.4): accepted, accepted with a corrected name, rejected, or left as an open question. The decision table is in that PR's description. Build against the catalogue, not against this list.

**Existing, used as is:**

| String | Release | Used for |
| --- | --- | --- |
| `signature:create` | R1 | Creating a signature. Held by the baseline of site roles, only on records where the role has another action that writes or decides (spec 01 section 3.3, A6). Both are needed |
| `signature:verify` | R1 | Running verification. Held by PM, tenant admin, contractor admin, both document controllers and the read-only auditor |

**Requested additions to the catalogue** (the leader edits spec 01 and regenerates the catalogue, `scripts/check_permission_catalogue.py`):

| String | Meaning | Default holders |
| --- | --- | --- |
| `signature:revoke` | Revoke a signature (maker-checker for financial and contract templates) | Tenant admin, PM (project scoped) |
| `stamp:view` | See the organisation's stamps and signatory list | Organisation admin, document controller of that organisation |
| `stamp:manage` | Create, version, rotate, activate, authorise signatories | Organisation admin only, own organisation (A2) |
| `stamp:revoke` | Revoke a stamp or version | Organisation admin only, with a second person |
| `stamp:apply` | Apply the stamp (also requires being an authorised signatory on the stamp) | Role-based per organisation, usually document controller or site engineer |

### 11.3 Requests to other documents (this session does not edit them)

| To | Request |
| --- | --- |
| Spec 01 section 10.1 | Assign E-numbers to E-REQ-1 to E-REQ-4 |
| Spec 01 section 3.3 | Add the four stamp strings and `signature:revoke` |
| Spec 01 R-25 and AC-26 | Reword: editing a signed record is blocked and a new version needs a new signature. The old signature stays valid for its version and shows `superseded` (section 6) |
| Spec 01 section 4.2 | Replace the one-line `signature_event` with a pointer to this design. Add `signed_subject`, `signature_key`, `org_stamp*` |
| ADR-0012 (key-management port) | Add `sign(keyId, bytes)` and `publicKey(keyId)` and a `signature.seal` key purpose (ES256, raw 64-byte r then s form) |
| ADR-0011 | Allow a per-action step-up window and ACR minimum. Reserve the R4 UAE PASS ACR values |
| ADR-0014 | Confirm: `signature_required` binds a `signature_event_id` (D3 already says so). Add a `bind` call in the decision transaction. Add a **reopen** action for a revoked signature. State that `signature_required` forbids deemed outcomes (already stated) |
| ADR-0017 | Provide: derived rendition with its own SHA-256, XMP metadata embedding, a stamp and signature block API, and regeneration idempotent on `signature_event_id` |
| ADR-0005 amendments and the RLS fitness-test registry | Add the TEN-ORG table class and the `app.party_org_id` setting it uses. State that signature evidence rows inherit the subject record's class, including CON (section 4.8) |
| ADR-0014 | Keep a CON decision's `signatureEventId` in a CON row, never in a base engine table (section 10) |
| `docs/api/conventions.md` (PR #71) | Confirm the idempotency scope, the 409 and 422 split, and the camelCase and `If-Match` rules used in section 11.1 |
| PR #69 (document control) | Confirm the forwarding-stamp ruling of section 9.7 and the `stamp.rendition_recorded` anchor |
| Spec 02 | Say link-based acknowledgement is not a signature (`link_asserted`). Align `submittal_stamp_events.signature_event_id` with section 9.4 |
| Spec 06 R-53 | State whether a manual-attendance co-sign is a signature event (this design assumes not) |
| Threat model | Add this design's threats (section 12.1) as rows or a cross-reference |

## 12. Threats, tests and slices

### 12.1 Threats this design must resist

| ID | Threat | Controls | Test |
| --- | --- | --- | --- |
| DS-T1 | **Repudiation.** The signer says they never signed | Step-up on the platform realm bound to the same `sub`. Intent text stored. Server time. Channel metadata. Audit anchor. Invitation-bound identity (LR-1). Limits: a shared password cannot be disproved, so MFA is required for money and contract steps | Evidence completeness test: every required field present and verifiable |
| DS-T2 | **Replay.** A captured request is sent again, or one signature is reused for another step | Single-use challenge bound to user, session hash, record, version, step and outcome (`challenge_id` unique on the event). The platform idempotency store (R6). `signature_binding` unique per signature. Nonce hash stored | Replay the commit with the same and a changed body. Bind one signature to two steps |
| DS-T3 | **Signing a different version than displayed** | The server renders the text and computes the digest. The commit re-loads the record and compares version and digest (`409 STALE_VERSION`). The UI shows the short digest. Visible-subject rule. Attachments hashed | Change the record between challenge and commit. Mask a field for the signer |
| DS-T4 | Forged or altered evidence by a database writer | `INSERT`-only grants, no-update triggers, server seal with a key the database user cannot reach, per-record chain, audit anchor | Mutation test: flip one byte in **each** stored evidence column (every column of `signature_event`, `signed_subject` and `signature_rendition`), then verify reports a finding. Columns are covered by the statement, `auth`, `channel_sha256` or `columns_hmac` (section 5.2) |
| DS-T5 | Back-dating or deleting a signature | Server clock only. Audit chain anchor. Chain uniqueness. Device time ignored | Delete a row and check `ANCHOR_MISSING`, `CHAIN_BROKEN` |
| DS-T6 | Stolen or hijacked session signs | Step-up within 5 minutes, same `sub`, MFA for sensitive steps, CSRF protection, rate limits, `auth.stepup.*` audit | Stale `auth_time`, wrong `sub`, missing CSRF |
| DS-T7 | Tenant IdP asserts "MFA, just now" (T-43) | Only platform-realm `acr` and `auth_time` count. Issuer allow-list | Token from a tenant IdP claiming a high ACR is refused |
| DS-T8 | Cross-tenant read or write | RLS on every table, tenant id inside the statement, tenant-scoped keys | RLS fitness test (ST-01), a cross-tenant verify test, and the CON test of section 4.8 |
| DS-T9 | Key compromise or loss | Rotation, retirement, compromise handling, public keys kept, anchor check, fail closed | Rotation test: sign under key 1, rotate, verify. Compromise test |
| DS-T10 | Automation signs (API key, AI, script) | API keys and devices cannot hold the permission (T-08). AI has no approval authority (ADR-0008). Step-up needs a human credential | A key-authenticated signing request is refused |
| DS-T11 | Stamp misuse: unauthorised person applies, revoked stamp used, stamp applied to another file | Signatory list, validity, `stamp:apply`, step-up, file hash in the statement, revocation with `effective_from`, rendition hash | Each of the five checks in section 9.5 |
| DS-T12 | A malicious tenant admin revokes legitimate signatures to dodge liability | `signature:revoke` is audited, needs a reason, needs a second person on financial and contract templates, revocation never deletes, event goes to the counterparties | Self-revoke and single-person revoke refused where required |
| DS-T13 | Signature stripped or pasted onto another PDF | PDF is not proof. Verify-file and embedded id comparison | Hash a modified PDF and expect no match |
| DS-T14 | Privacy leak of the mark, IP or location | S3 encryption, redaction, masking on read, geolocation off by default | Log and API output scan for S3 values |
| DS-T15 | Concurrent signing breaks the chain | Record row lock, unique `prev_evidence_sha256` | Concurrency test: parallel signatures on one record give one linear chain and no duplicate |
| DS-T16 | Hash or truncation confusion: someone relies on the short code | The short code is a lookup aid. Verification always uses the full hash | Collision-free lookup test with two close codes |
| DS-T17 | **Commercial leak.** Signature rows, snapshots, renditions, events, notifications or the bundle expose a CON record (an amount, a contract id or a record reference) to a non-party such as a consultant | Subject-class inheritance, visibility through the record, CON events without `recordRef`, ADR-0017 `commercialScope`, 404 on hidden ids (section 4.8) | A consultant who is not a contract party gets nothing for a CON-signed record: no history, verdict, bundle, event or notification. The RLS fitness test (no signature table with a nullable `contract_id`, section 10) and a view test (the `security_invoker` view returns no `con_` row to a non-party) back it |

### 12.2 Test approach (Engineering Standards section 6)

- **Unit, no I/O** (`@pm/signature-core`): golden vectors for canonicalisation and hashing (fixed inputs, fixed outputs, checked in), intent text version guard, statement builder, verification steps one by one, all findings reachable, status derivation. Injected clock and random source.
- **Mutation checks:** every stored evidence column is flipped in turn and verification must flag it. Any column that can change without a finding is a design bug.
- **Integration** (Testcontainers Postgres, runs in CI only, no Docker in worker containers): RLS isolation, append-only triggers for every role including a superuser in replica mode, the unique chain constraint, idempotency, the retry path.
- **Concurrency:** parallel commits on one record, parallel binds of one signature, commit against a record edit.
- **Contract tests** of the key port with a fake and with a local development key adapter. The real provider adapters are tested in the ADR-0012 slices.
- **E2E (critical journey only):** sign an approval on web, then on a phone viewport; stamp and download a rendition; verify a file.
- **Test names** describe behaviour, for example `rejects_commit_when_record_changed_after_challenge`.

### 12.3 Observability and troubleshooting

Logs are structured JSON with `requestId`, `tenantId`, `signatureEventId`, `challengeId`, `recordRef`, `kind`, `verdict`, `findings` and the problem `code`. They never contain statement text, names, marks, IPs or locations. Metrics: challenge, commit and verify rates, errors by code, commit latency (a KeyPort call dominates), key-port failure rate, step-up failure rate, and a gauge of `unbound` signatures older than the expiry (a sign of a broken engine integration). A `verification_failed` result logs at `error` and raises an alert, because an integrity failure is a security event.

| Symptom | Likely cause | First check |
| --- | --- | --- |
| `STALE_VERSION` (409) | The record changed while the dialog was open | Compare `challenge.subject_sha256` with a fresh snapshot, and the record's audit entries |
| `STEP_UP_REQUIRED` repeats | Token from a tenant IdP, or ACR below the minimum | `auth.stepup.*` audit events and the template's `signature_acr_min` |
| `SIGNATURE_NOT_BOUND_TO_STEP` | The decision names a signature from another step or outcome | The challenge `context` against the decision request |
| Verification says `SEAL_INVALID` | Wrong `kid`, a corrupt `seal_signature`, or a key-port encoding mismatch (DER instead of raw) | `signature_key` row for `seal_kid`, then the golden vector test |
| Verification says `ANCHOR_MISSING` | Audit write was skipped, or an event was removed | Audit chain verification around `signed_at` |
| Stamp shows `RENDITION_MISMATCH` | The rendition was regenerated and the new hash was not recorded | `signature_rendition` rows for the event |
| Many `unbound` signatures | The engine call fails after commit | Engine errors with the same `requestId` |

### 12.4 Slice plan

Each slice is a small PR with its own tests. Dependencies are in the last column. A slice does not start before its dependencies are merged.

| Slice | Content | Key tests | Depends on |
| --- | --- | --- | --- |
| S1 | `@pm/signature-core`: JCS, statement builder, intent texts, evidence envelope, verifier, offline bundle verifier. No I/O | Golden vectors, mutation per field, all findings | None |
| S2 | Key port `sign` and `publicKey` (ADR-0012 extension), development adapter, `signature_key` table and rotation job | Port contract tests, rotation and compromise | ADR-0012, tenancy core |
| S3 | Schema, RLS, append-only triggers, grants for all tables above | RLS fitness, trigger tests, unique chain | Tenancy core, audit log, **D-2** (the document-control registry feature for child-of-record policies, section 14 item 7) |
| S4 | Challenge and commit services, step-up guard, policy checks, `SignableRecordPort`, audit events, problem codes | Replay, changed subject, stale auth, wrong sub, idempotency | S1 to S3, ADR-0011 module, policy service |
| S5 | Engine integration: `bind` in the decision transaction, unbound expiry, withdraw | Bind once, wrong step, concurrent binds | S4, ADR-0014 engine |
| S6 | Verification service, history and verify endpoints, verify-file, evidence bundle | Every finding reachable end to end | S4, audit chain verify |
| S7 | PDF signature block and verification code through the document pipeline | Rendition hash recorded, band for superseded | S4, ADR-0017 |
| S8 | Organisation stamps: objects, lifecycle, signatory list, application (company, forwarding and review-code stamps, section 9.8), rendition record | The five detection checks, lifecycle, revoke with `effective_from`, the review-code tests of section 9.8 | S4, S7, document-control module |
| S9 | Revocation and supersession, events E-REQ-1 to E-REQ-4 through the outbox | Maker-checker, event contents, supersession chain | S5, ADR-0013 outbox |
| S10 | Web signature dialog and mark pad (drawn and typed, bilingual, RTL, keyboard accessible), then mobile | Axe checks, Playwright journey | S4, web frame |
| S11 (R2) | Offline capture and deferred sealing (section 14, question 5) | Offline then sync flow | Mobile offline slice |
| S12 (R4) | UAE PASS external signatures | Staging flows | UAE PASS onboarding, spike in R2 |

## 13. Counsel questions

Mark every answer with the source. None of these were resolved by this design.

1. Is a platform-sealed basic signature enough for each R1 approval type in section 2.3 under UAE law and under each government client's rules? Article 28(7)(c)–(d) lets a government entity set the signature form and security level, so what do RTA, DEWA and other expected clients require? Which approval types (variation, IPC, TOC, permits, NOC) need an advanced or qualified signature? (Research section 5.4, question 2.)
2. Does the basic signature meet Article 19 limbs 2 and 3 but fail limb 1 (the key is the platform's, not under the signer's control), so that "advanced" must not be claimed? What are the technical requirements of limb 4 in Cabinet Resolution No. (28) of 2023? (Content UNVERIFIED, not read.)
3. Is the electronic-seal concept in the Decree-Law relevant to an organisation stamp, and what must a stamp do to qualify? Can UAE PASS eSeal be used for it?
4. Is the wording "Electronic approval recorded by the platform" acceptable, and what wording must appear on documents given to authorities?
5. Is our evidence admissible and sufficient under UAE evidence rules (Article 18(1) bars only form-based exclusion), including the server clock as the time source? Article 18(5) says a qualified date and time needs a Qualified Electronic Time Stamp: for which contract-critical steps do we need one?
6. Retention of signature evidence: the 10-year product default, limitation periods for construction disputes, and the conflict with PDPL erasure (threat model D-14). Is it acceptable that erasure is done by **destroying the per-person data key** (crypto-shredding), so the name snapshot, IP address and geolocation become unreadable while the statement, the tenant-key HMACs, the chain and the seal remain and still verify? Is unreadable ciphertext that is kept 'erased' for PDPL purposes?
7. Are the tenant-key HMACs (`snapshotHmac` and the column HMACs), which are **not** shredded, personal data for PDPL purposes after the data key is destroyed (threat model D-14)? Is storing the full IP address (encrypted) justified, and does geolocation capture need a notice or consent?
8. Does a delegate signing "acting for" a person bind the delegator under the contract forms the clients use?
9. Is an acknowledgement through a secure link with no login acceptable as a receipt, given it is not a signature?
10. Which party may sign for a company (authority to bind)? Does the stamp signatory list satisfy a client's authorised-signatory requirement, or does it need a power of attorney on file?
11. Is UAE PASS a designated qualified trust service provider (the research marks this UNVERIFIED)?

## 14. Open questions

For the leader (technical):

1. Per-tenant seal keys cost one KMS key per tenant and rotation epoch. Accept, or use one key per client deployment and rely on the tenant id inside the statement for isolation? Recommendation: per tenant, revisit if KMS cost matters at scale.
2. Maker-checker for revocation: confirm "second person on financial and contract templates only" as the default.
3. A **reopen** action in the engine for revoked signatures (ADR-0014 follow-up): build in R1, or show a blocking banner until R2?
4. Step-up window 5 minutes and MFA on the money and contract steps in section 2.3: confirm, or move some rows to password-only.
5. Offline signing (spec 01 OFF-12, R2): this design proposes that an offline capture stores only an intent plus mark and creates **no evidence** until it syncs and the user passes a fresh step-up online. A signature with device time only would weaken the freshness rule. Confirm before slice S11.
6. The geolocation default: off unless a template turns it on. Confirm.
7. Slice S3 depends on the registry feature that lets a child table name its parent's `record_type` for the GRT policy (item D-2 of the document-control design). Confirm that it lands before S3.
8. Record-snapshot storage in the WORM store for every signed record could be large for big records (BOQ, IPC). Cap and compress (zstd) snapshots, or store a hash tree? Recommendation: compress now, measure.

For the owner (business):

1. Which R1 approvals must show a signature mark on the PDF to be accepted by the government clients you expect (RTA, DEWA and others)?
2. Is "Electronic approval recorded by the platform" acceptable wording on documents you hand to authorities?

## 15. Verification evidence for this document

This is a design document. The leader reviewed `ce07cf4` and required the fixes now in this version: the Article 19, 28(7), 18(1) and 18(5) corrections, CON inheritance (section 4.8), the forwarding stamp (section 9.7), route and code alignment (sections 7.3 and 11.1), column HMACs (section 5.2) and the rendition anchor (section 5.4). The step-up header citation (RFC 9470) was checked against the RFC text. It was checked against the spec sections, ADR-0011 (PR #29), ADR-0014 (PR #43), the UAE PASS research (PR #50) and the document-control design (branch `claude/p4-design-document-control`). Facts that came second-hand, were not re-read, or could not be verified are marked UNVERIFIED in sections 2.2, 8 and 13. ADR-0017, ADR-0012 and L-042 to L-044 were not readable from `main` when this was written; the assumptions made are listed in section 11.3.
