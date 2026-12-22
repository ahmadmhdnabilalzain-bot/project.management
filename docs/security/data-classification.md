# Data classification policy

- **Status:** Draft v0.1 for leader review, written 2026-12-07 after owner instruction L-030 (government clients are likely).
- **Purpose:** define our S0 to S4 labels once, map them to the government classification levels a client may apply, and set the handling rules per level, including a per-tenant classification label that makes the platform enforce stricter handling.
- **Authority:** this page proposes. Rows marked **Decided** restate a decision that already exists in a cited document. Rows marked **Proposed** are new and need a leader ruling before they bind any spec or code. Legal readings go to counsel.
- **Related:** `docs/security/government-compliance.md` (requirements GOV-01 to GOV-25), `docs/security/threat-model.md`, `docs/security/supplier-security-pack.md`.

**One installation per client (L-059, L-060, RULINGS §13).** Each client has its own server, database, object store, identity service and keys, and an installation holds exactly one tenant: the host. There is no shared server, no operator plane for many clients and no sign-in across installations. Where this document says multi-tenant or shared product, read: each client's installation.

## 0. How to read this page

### 0.1 Citation conventions

| Short form | Meaning |
| --- | --- |
| `ADR-000n` | `docs/decisions/000n-*.md` |
| `S01 §x`, `S01 R-n`, `S01 OFF-n` | `docs/product/modules/01-platform-core.md`, section, business rule or offline requirement. Likewise `S06` and `S07` |
| `TM T-nn`, `TM D-nn` | A threat row or open decision in `docs/security/threat-model.md` |
| `GOV-nn` | A requirement in `docs/security/government-compliance.md` |
| `Std §n` | `docs/ENGINEERING_STANDARDS.md` |
| VERIFIED | The text was read on an official government page on 2026-12-07 |
| UNVERIFIED | The text was not read on an official page. The reason is given. It is never evidence |

### 0.2 Two different kinds of label

Our **S-classes** label a *field or record*: who inside a project may see it and how it must be protected. A **government level** (Open, Confidential, Sensitive, Secret in Dubai) labels a *data set held by a government entity* and says who may receive it. They answer different questions, so they are not the same scale. This page therefore keeps both and connects them in two ways:

1. A mapping from each S-class to the government level we expect a client to give it (section 2.4).
2. A **tenant classification ceiling** (section 3): the level a government tenant sets for its whole data set. The platform then applies the stricter of the field's S-class handling and the tenant ceiling handling (section 4.3).

## 1. Our labels (S0 to S4)

These definitions are copied from `S01 §3.5` and are the only definitions. Other documents must cite this section or `S01 §3.5` and never restate the table.

| Class | Name | Examples | Rule (Decided, S01 §3.5) |
| --- | --- | --- | --- |
| S0 | Public within project | Titles, statuses, dates | Visible to anyone with `view` |
| S1 | Party-internal | Internal comments, draft notes, cost codes | Visible only to the owning organisation |
| S2 | Commercial | Rates, BOQ prices, contract values, IPC amounts | Needs commercial clearance. Masked as `••••` otherwise. Every view of S2 export is logged |
| S3 | Personal data | Emirates ID, passport, visa, labour card, injury details, photos of faces | Application-level field encryption (ADR-0005). Needs `worker:view_identity` or `incident:view`. Every view is logged |
| S4 | Wage and financial personal | Wages, deductions, bank details | Needs `worker:view_wage`. Encrypted. Viewing is logged. Never exported without `export` plus justification |

Masking is done server-side and a masked field never reaches the browser (`S01 §3.5`).

Two related labels exist and are **not** classification levels:

- **Confidentiality tag** (`S01 §3.2`, condition A8): a record tagged `restricted` is visible only to users on its access list. It narrows *who* may see a record and works at any S-class.
- **Legal hold** (`S01 R-16`, ADR-0007): blocks purge. It is a retention state.

The S-class of a field is set by the spec that defines the field (for example `S06 §4.1` for worker fields). A field with no stated class is S1 until its spec says otherwise (**Proposed**, so that an unlabelled field is never treated as public).

## 2. Government classification levels and the mapping

### 2.1 Dubai (VERIFIED)

Source: Resolution No. (2) of 2017 Approving the Policies Document on Classification, Dissemination, Exchange, and Protection of Data in the Emirate of Dubai, official Dubai Legislation Portal, read 2026-12-07: <https://dlp.dubai.gov.ae/Legislation%20Reference/2017/Resolution%20No.%20(2)%20of%202017.html>. The English text is a translation. The Arabic text prevails (see `GOV-05`).

| Level | Definition in the policy | Article |
| --- | --- | --- |
| Open Data | Dubai Data that may be disseminated without restrictions or with minimum restrictions. It may not be published if that discloses Personal Data, Private Entities Data or Private Entities Sensitive Data, or infringes intellectual property | Art. 15 and definitions. Data that is not Open is Shared (Art. 15(b)) |
| Shared Data, Confidential | Disclosure to the public or third parties may cause **limited damage** to the public interest or to persons. Includes disclosing Personal Data (not Sensitive Personal Data) for a purpose other than the one it was collected for, and limited financial loss or competitive harm to a private entity | Art. 1 definitions. Sub-categories Art. 16. Criteria Art. 17 |
| Shared Data, Sensitive | Disclosure to the public, or exchange by Government Entities on other than a need-to-know basis, may cause **significant damage**. Includes disclosing Sensitive Personal Data (for example health) or Private Entities Sensitive Data (revenues, profits, customer lists, know-how) for another purpose, and significant financial loss to a person | Art. 1 definitions. Sub-categories Art. 16. Criteria Art. 18 |
| Shared Data, Secret | Disclosure is illegal and may cause **very serious damage** to the public interest, national security or persons. A Government Entity is **prohibited from exchanging Secret Data through the Dubai electronic platform** | Art. 1 definitions. Sub-categories Art. 16. Criteria Art. 19. Platform ban: Art. 8(c) |

Related: Law No. (26) of 2015 (Regulating Data Dissemination and Exchange in the Emirate of Dubai) and Law No. (24) of 2023 (Dubai Data and Statistics Establishment), both read 2026-12-07 on the same portal (`GOV-03`, `GOV-05`). The policy says each Government Entity classifies the data it holds, so **the client, not us, decides the level** of its data.

### 2.2 Abu Dhabi (UNVERIFIED)

No Abu Dhabi classification text was read on an official page. The authority is now the Department of Government Enablement (DGE) (`GOV-10`, VERIFIED redirect only). The standards that apply to Abu Dhabi government entities and any "Restricted" hosting rule were found only through secondary sources (`GOV-11`). **No Abu Dhabi level names or definitions are stated on this page.** Section 2.4 leaves the column to be filled when the text is obtained (section 6, item 2).

### 2.3 UAE Information Assurance Standard and the federal layer (UNVERIFIED)

The official UAE IA Regulation PDF could not be retrieved (`GOV-14`), so no level names are stated here. A vendor data-sheet says the IA control set requires an information classification scheme. That is a lead only and gives no levels. The UAE Smart Data Framework and the National Cloud Security Policy were also not read in full (`GOV-12`: the policy page says consumers must classify data). Section 2.4 leaves the column to be filled (section 6, items 3 and 4).

### 2.4 Mapping table

The mapping states the **Dubai level we expect a client to assign** if it classifies our field class on its own. It is a **Proposed** starting point for client conversations and counsel review, because the policy leaves classification to the client. The reasoning cites the Dubai criteria above.

| Our class | Dubai level (expected, Proposed) | Reasoning | Abu Dhabi | UAE IA / federal |
| --- | --- | --- | --- | --- |
| S0 Public within project | Confidential (Shared) | Project titles, statuses and dates of a private contractor's project are not Open: they are Private Entities Data held in a shared project. Disclosure outside the project could limit its competitiveness (Art. 17(5)). We never publish as Open Data | Not mapped (UNVERIFIED) | Not mapped (UNVERIFIED) |
| S1 Party-internal | Confidential (Shared) | Internal comments and drafts of one party. Disclosure to other parties may cause limited competitive harm (Art. 17(5)) | Not mapped | Not mapped |
| S2 Commercial | Sensitive (Shared) | Rates, BOQ prices and contract values are Private Entities Sensitive Data (revenues, know-how, Art. 18(1), 18(6)). Disclosure for another purpose may cause significant financial loss | Not mapped | Not mapped |
| S3 Personal data | Confidential (Shared) for identity documents, **Sensitive** for injury and health details | Personal Data other than Sensitive Personal Data is Confidential (Art. 17(1)). Injury details are health information, which is Sensitive Personal Data and therefore Sensitive (Art. 18(1)) | Not mapped | Not mapped |
| S4 Wage and financial personal | Sensitive (Shared) | Art. 18(4) covers "significant damage to the assets of a Government Entity or a Person" and names neither wages nor bank details. Disclosure of wages and bank details is **arguably within 18(4); not named**. This is our reading. Counsel to confirm | Not mapped | Not mapped |
| (none: out of scope) | Secret (Shared) | The product must **refuse** data a client classifies Secret (section 3.4) | Not mapped | Not mapped |

Rule for any government client: **the client's own classification of a data set always wins over this table.** The table only tells us what to expect and which questions to ask.

## 3. Per-tenant classification ceiling (requirement)

### 3.1 The label

A tenant may be classified to a government level. This page adds a tenant-level setting. It is a **Proposed** schema and policy change (`GOV-04`), cheap now and expensive after tenants exist.

| Field | Values | Meaning |
| --- | --- | --- |
| `classification_scheme` | `none` (default), `dubai`, `abu_dhabi`, `federal_ia`, `client_defined` | Which scheme the client uses |
| `classification_level` | `STANDARD` (default), `CONFIDENTIAL`, `SENSITIVE`, `SECRET` | An **ordered** ceiling. `SECRET` is not accepted (section 3.4) |
| `classification_label` | Text, optional | The client's own wording, shown in the UI and in exports. It never changes enforcement |
| `classification_set_by` and `classification_evidence_ref` | User and a contract or letter reference | Who set it and the document that justifies it |

The four ordered values are our internal enforcement scale. A scheme row maps the client's names onto it. For `dubai` the mapping is Open or unclassified to `STANDARD`, Confidential to `CONFIDENTIAL`, Sensitive to `SENSITIVE`, Secret to refused. The `abu_dhabi` and `federal_ia` mappings are written when the texts are obtained (section 6). Until then a client with one of those schemes is onboarded as `client_defined`, with the level agreed in writing.

### 3.2 Who may set it

- **Proposed:** a platform operator sets the initial value at onboarding, from the signed contract, with `classification_evidence_ref`. The tenant administrator may **raise** the ceiling but not lower it. Lowering needs a platform operator, a second approver and a written reason.
- Every change is an audit event with both identities and the evidence reference (`S01 R-12`).
- A project may set a **higher** ceiling than its tenant (for example a sensitive government project inside a mixed tenant) and never a lower one. **Proposed.**

### 3.3 What the platform enforces

The effective handling of any field is the stricter of its S-class handling and the tenant ceiling handling (section 4.3). The enforcement points are:

| Enforcement point | What the ceiling changes | Where it lives |
| --- | --- | --- |
| Storage and residency | Production data, backups, logs and keys in the UAE for every level. No processing outside the UAE at `CONFIDENTIAL` or above | Deployment (ADR-0012, pending), ADR-0005 |
| Encryption | Field encryption extends beyond S3 and S4 at `SENSITIVE` (section 4.2) | Crypto port (`TM T-15`) |
| Access | Stricter need-to-know: a `SENSITIVE` tenant's S2 fields need an explicit clearance, not a role default | Policy service (ADR-0005) |
| Export | Export needs a justification and is audited at `CONFIDENTIAL` or above, and is blocked for S3 and S4 at `SENSITIVE` unless the tenant enables it | `ExportWriter` (`TM T-30`, `T-41`) |
| AI | Off unless the tenant opts in. At `SENSITIVE` always off until AI residency is verified | `ai` module (ADR-0008) |
| Offline and devices | No S2 to S4 fields on a mobile device at `SENSITIVE` | S01 OFF-15 |
| Logging | Reads of S2 and above are audited at `CONFIDENTIAL` or above | Audit module (`S01 R-12`) |
| Notifications | No names or project text in push or email at any ceiling (already decided for push) | ADR-0009 L5 |

### 3.4 Refusing Secret data

Under the Dubai policy a government entity may not exchange Secret Data through the Dubai platform (Art. 8(c)). The product is not a place for it either. **Proposed:** the platform refuses to onboard a tenant, project or data set classified `SECRET`. The refusal is a documented onboarding rule, not a technical filter, because only the client knows what its data is. If a client insists, the answer is a dedicated deployment (Phase 11, `ADR-0005`, `ADR-0012`), designed separately and not offered before it exists. Counsel to confirm (`GOV-04`, `GOV-11`).

## 4. Handling rules

The first table restates what is decided per S-class and marks what is proposed. The second adds the tenant ceiling.

### 4.1 Per S-class

| Control | S0 | S1 | S2 | S3 | S4 |
| --- | --- | --- | --- | --- | --- |
| **Storage and encryption** | Tenant row under RLS (ADR-0005). TLS 1.2 or higher in transit. Encryption at rest (S01 NFR table). Decided | Same | Same | Same, plus **application-level field encryption** with per-tenant data keys wrapped by a KMS key (ADR-0005, `TM D-07`). Blind index is an HMAC with a per-tenant key (`TM T-15`). Decided | Same as S3. Decided |
| **Access** | Anyone with `view` (S01 §3.5) | Owning organisation only (A2) | Commercial clearance. Masked otherwise | `worker:view_identity` or `incident:view`. Masked by default (S06 §3) | `worker:view_wage`. No role holds it in R1 (S06 §3) |
| **Logging** | No personal data in logs (Std §5). Decided | Same | Every view of an S2 export is logged (S01 §3.5). Decided | Every view logged. Log redaction extended to these field names (`TM T-29`). Decided | Same as S3 |
| **Audit content** | Identifiers and hashes only, never personal values and never the client IP (S01 R-37, TM D-14). Decided | Same | Same | Same | Same |
| **Export** | `report:export` or `dashboard:export`, through `ExportWriter` (formula-injection safe, `TM T-41`). Decided | Owner organisation only. Decided | Masked unless cleared. Logged. Decided | Needs `export` and is audited. Decided | **Never exported without `export` plus justification** (S01 §3.5). Decided |
| **Mobile and offline** | Allowed | Allowed | Only where the role needs it and the device is attested (`TM D-10`). Decided | **Never stored offline** (S01 OFF-15) | **Never stored offline** (S01 OFF-15) |
| **Kiosk and device display** | Allowed | Not shown | Not shown | Never ID numbers or dates of birth. Document type only on failure (ADR-0010 D3) | Never shown |
| **AI use (ADR-0008)** | Allowed within the caller's permissions, tenant opt-in | Only for users of the owning organisation | Masking applies in AI context (S07 §3.3). Decided | **Proposed:** excluded from AI context by default | **Proposed:** never sent to a model |
| **Retention** | Tenant policy. Default 10 years after project closure (product default, legal basis UNVERIFIED, S01 §7 rules 7 and 8). Legal hold blocks purge (S01 R-16). Operational log retention: section 4.4 | Same | Same. Tax and accounting retention is set by spec 07 and UNVERIFIED | PDPL erasure pseudonymises the business record and never edits the audit log (S01 R-37). Retention period UNVERIFIED | Same as S3 |
| **Backups** | Encrypted, UAE only (ADR-0005, S01 NFR table) | Same | Same | Same. Backup keys held outside DBA control (`TM T-15`) | Same |

### 4.2 Added by the tenant ceiling (all rows Proposed)

| Control | `STANDARD` | `CONFIDENTIAL` | `SENSITIVE` |
| --- | --- | --- | --- |
| **Storage and encryption** | As section 4.1 | As `STANDARD`. Processing in the UAE only. No cross-region copy | Field encryption extended to S2 fields as well as S3 and S4. A **dedicated KMS data key per project** where the deployment's KMS allows. Deployment-level isolation is the preferred answer to a stricter ask |
| **Access** | As section 4.1 | S2 and above need an explicit clearance grant, not a role default | Need-to-know by named user: the S2 clearance and the A8 `restricted` tag are used on the data set by default |
| **Logging and audit** | As section 4.1 | Every read of S2 and above is audited without the value | Same, and audit export to the client's SIEM is switched on (`GOV-25`) |
| **Export** | As section 4.1 | Justification text required and audited for any export that holds S2 or above | S3 and S4 blocked unless the tenant enables them. Every export carries the classification label |
| **Offline and devices** | As section 4.1 | S2 offline only with an attested device | **No** S2, S3 or S4 offline |
| **AI use** | Opt-in per tenant (ADR-0008) | Opt-in per tenant, UAE processing only | **Off** until AI data residency is verified (ADR-0008 follow-up) and the client agrees in writing |
| **Retention** | As section 4.1 | The client's records schedule overrides ours where stricter | Same |
| **Notifications and email** | No names, project text or personal data in push (ADR-0009 L5) | Same for email bodies | Same, and links always need sign-in |
| **Support access** | Break-glass, ticketed, audited (`TM T-27`) | Same, and the client is told | Same, and **no support access to the data set** without the client's written approval each time |

### 4.3 The stricter-wins rule and worked examples

**Rule (Proposed):** for any field, apply the stricter value of each control from its S-class column and the tenant ceiling column. A tenant ceiling never relaxes an S-class rule. An S-class rule never relaxes a ceiling.

| Case | Result |
| --- | --- |
| A `STANDARD` tenant, an S2 BOQ price | S2 rules only: masked unless cleared, export logged |
| A `SENSITIVE` tenant, the same BOQ price | Field-encrypted, explicit clearance, never offline, export blocked unless enabled, AI off |
| A `CONFIDENTIAL` tenant, an S0 drawing title | S0 rules apply. The audit and justification rules for S2 and above do not reach S0. Residency is UAE only, as for every tenant |
| A `SENSITIVE` tenant, a worker's injury detail (S3) | S3 field encryption, `incident:view`, never offline, export blocked, no AI, no support access without approval |

### 4.4 Cross-cutting rules

These rules apply to every tenant and every ceiling. They come from leader rulings of 2026-12-07 and are **Decided** unless marked.

| Item | Rule | Source |
| --- | --- | --- |
| **Event payloads** | Events published through the outbox carry **S0 and S1 data only**: identifiers and non-sensitive state. S2 to S4 values are never put in an event payload, and consumers fetch them from the API under the caller's permissions | Leader ruling 2026-12-07. ADR-0013 (event outbox) is pending |
| **Client IP address** | A client IP address in a request log is **personal data**. It is handled at S2 strength: restricted to security and operations roles, never shown to another party, and used **only for security and abuse handling**. It is **never written to the audit log**. The access log keeps a truncated IP only (S01 §4.2 `access_log`). *Labelling note:* S2 means "Commercial" in section 1, so this is a deliberate exception that borrows S2 handling. Field encryption of every log line (the S3 rule) is not practical. The leader may prefer a dedicated class | Leader ruling 2026-12-07. S01 §4.2 |
| **Operational log retention** | Demo logs are kept **30 days or less**. Production retention follows the client deployment profile (ADR-0012 pending). Audit events follow section 4.1 | Leader ruling 2026-12-07. ADR-0012 (pending) |
| **Audit log content** | Identifiers and hashes only, so PDPL erasure never edits it | S01 R-37, TM D-14 |

## 5. Gaps and work items

| Gap | Why it matters | Work item that closes it | GOV |
| --- | --- | --- | --- |
| Tenant classification label does not exist in spec 01 or ADR-0005 | Government tenants cannot be handled differently | Amend spec 01 §3.5 and ADR-0005 with section 3. Add `classification_*` to the tenant entity and a policy-service hook | GOV-04, GOV-11 |
| No rule that refuses Secret data | A client could load Secret data by mistake | Add the onboarding rule and a contract clause | GOV-04 |
| Abu Dhabi and UAE IA level names are unknown | The mapping columns are empty | Owner's local session fetches the texts (section 6) | GOV-11, GOV-14 |
| No written "no secondary use of tenant data" statement | Dubai policy limits use to the intended purpose | State it in ADR-0005 and ADR-0008, covering analytics and training | GOV-03 |
| S01 R-12, S01 AC-24 and the `audit_event` row in S01 §4.2 still list the client IP in audit events, which contradicts section 4.4 | The audit log would hold personal data | The spec-edit pass removes the IP from audit events and keeps it in `access_log` (truncated) and request logs only | none |
| Handling for fields with no S-class | A new field could ship unlabelled | A contract test that every column in a table of S1 to S4 data carries an S-class tag, using the permission-catalogue pattern | none |
| Ceiling enforcement is not designed per module | Section 4.2 is not implementable until each module states its S-classes | Spec-edit pass: each spec lists its fields by S-class (spec 06 and spec 07 already do for most) | GOV-04 |
| Retention periods for S2 to S4 are UNVERIFIED | A client may ask for a statutory period | Counsel confirms tax, labour and PDPL periods (`S01 §7` rules 7 and 8) | none |
| AI residency | `SENSITIVE` tenants need AI off with certainty | ADR-0008 follow-up: verify model hosting regions | GOV-16 |

## 6. Sources read and UNVERIFIED list

### 6.1 Read on 2026-12-07

| Source | Result |
| --- | --- |
| <https://dlp.dubai.gov.ae/Legislation%20Reference/2017/Resolution%20No.%20(2)%20of%202017.html> | Read. Definitions and Articles 1, 8 and 15 to 19 used above |
| <https://dlp.dubai.gov.ae/Legislation%20Reference/2015/Law%20No.%20(26)%20of%202015.html> | Read through `GOV-03`. Not re-read for this page |
| <https://dlp.dubai.gov.ae/Legislation%20Reference/2023/Law%20No.%20(24)%20of%202023%20Dubai%20Data.html> | Read through `GOV-05`. Not re-read for this page |
| `S01 §3.5`, `S01 OFF-15`, `S01 R-37`, `S06 §3`, `S07 §3.3`, ADR-0005, ADR-0008, ADR-0009 L5, ADR-0010 D3 | Read in this repository |

### 6.2 UNVERIFIED, to confirm

| # | Item | What was tried | What to confirm |
| --- | --- | --- | --- |
| 1 | Dubai Data Manual and the Data Classification Standards the policy refers to | Not found on the portal pages read | The detailed classification criteria and any handling requirements per level. The policy says classification and protection standards are in the Manual |
| 2 | Abu Dhabi government information security and data management standards, and any "Restricted" hosting rule (`GOV-11`) | A web search found only a reference to the standards in the UAE IA Regulation and nothing on a DGE page | Official level names, definitions, handling and cloud rules, and the approval path for public cloud |
| 3 | UAE Information Assurance Standard (current version) classification control | The official PDF at `government.ae` failed TLS verification (certificate name mismatch) and the `u.ae` page returned 404. TLS verification was not bypassed | Whether it names levels, and who is bound (`GOV-14`) |
| 4 | UAE Smart Data Framework and National Cloud Security Policy PDF (V2.0) | The `u.ae` media link returned 404. The cloud policy page was read through `GOV-12`, the PDF was not | Classification wording and sovereignty tiers (`GOV-12`) |
| 5 | Whether a private SaaS vendor is bound by the Dubai policy | Art. 12 of Law No. 26 of 2015 covers "persons determined by the Competent Entity" (`GOV-03`) | Counsel to confirm |
| 6 | Our mapping of S4 and of identity documents to Confidential or Sensitive | Our reading of Art. 17 and 18 | The client's own classification and counsel |
| 7 | Retention periods for tax, labour and personal data | S01 §7 rules 7 and 8 | Counsel and spec 07 |

Secondary leads (a vendor data-sheet on the IA control, a consultancy note on the IA versions) were used only to decide what to verify and are not cited as evidence.
