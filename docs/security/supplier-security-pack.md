# Supplier security pack

- **Status:** Draft v0.1 for leader review, written 2026-12-07 after owner instruction L-030 (government clients are likely).
- **Purpose:** answers to the standard vendor-questionnaire areas, drawn only from our decided documents, with every gap shown. A government client (for example a DEWA or RTA procurement team) can be sent the answers once the leader has reviewed them.
- **Companions:** `docs/security/government-compliance.md` (requirements GOV-01 to GOV-25), `docs/security/data-classification.md`, `docs/security/threat-model.md`.

## 0. Read this first

### 0.1 Honest scope statement

The product is **pre-release**. The foundation (API skeleton, row-level security, logging, CI) is merged. Platform core (Phase 3) and every module are not built yet. Most answers below describe **decided designs**, not running controls. The **Status** column says which. **Do not send this pack to a client without checking each row's status and updating it.** No answer here claims a certification, a test report or a policy that does not exist.

### 0.2 Status legend

| Status | Meaning |
| --- | --- |
| **In place** | Implemented and checked in the repository or its CI today. The source names the file or job |
| **Designed** | Decided in an ADR, spec or the threat model, with a phase that builds it. Not running yet |
| **Planned** | A target or intention with no design detail yet |
| **Gap** | No decision exists. The row names the GOV requirement and the work item that would close it. We do not invent a control |

### 0.3 Citation conventions

| Short form | Meaning |
| --- | --- |
| `ADR-000n` | `docs/decisions/000n-*.md`. ADR-0012 (deployment targets) and ADR-0013 (event outbox) are being written and are cited only as pending |
| `S01 §x`, `S01 R-n`, `S01 OFF-n` | `docs/product/modules/01-platform-core.md`. Likewise `S04`, `S06`, `S07` |
| `TM T-nn`, `TM D-nn`, `TM ST-nn` | A threat, decision or test in `docs/security/threat-model.md` |
| `DC §x` | `docs/security/data-classification.md` |
| `GOV-nn` | A requirement in `docs/security/government-compliance.md` |
| `Std §n` | `docs/ENGINEERING_STANDARDS.md` |
| `L-nnn` | An owner instruction in `docs/LEDGER.md` |

### 0.4 The product in three lines

A UAE construction project platform, installed once per client (L-059) and used on that client's projects by developers, consultants, contractors and subcontractors (L-014, L-023). A TypeScript modular monolith on PostgreSQL with row-level security. Identity is handled by Keycloak, files by object storage with an S3 API, and background jobs by BullMQ queues (ADR-0004). Demos run on Render and Neon with synthetic data only. Production runs per client in the UAE on the hosting chosen for that client (L-031, ADR-0012 pending).

## 1. Governance and policies

| # | Question | Answer | Status | Source |
| --- | --- | --- | --- | --- |
| 1.1 | Who owns information security? | The leading technical session owns every technical and security decision, and the owner gives business direction only. No named security officer or CISO role exists | In place (operating model). **Gap** for a named officer, GOV-24 | `CLAUDE.md` rules 1 and 4, L-001, L-006 |
| 1.2 | Do you have written security policies? | Engineering Standards §7 (security), §5 (observability), §8 (data), §12 (change), §14 (definition of done), ADRs for hard decisions, and a vulnerability disclosure policy. A full ISMS policy set (access control, acceptable use, asset management, supplier management, and so on) does not exist | In place for engineering rules. **Gap** for the ISMS set, GOV-02 and GOV-20. Work item: write the policy set when a certification path is chosen | Std §5, §7, §8, §12, §14, `SECURITY.md` |
| 1.3 | Which security standard do you build to? | OWASP ASVS 5.0.0 Level 2 for the whole platform, plus Level 3 for authentication, access control and tenant isolation, session management, audit logging, and approval and signature integrity | Designed. The control map and test plan exist and the controls are built phase by phase | S01 §7 row 10, TM §4, TM §5 |
| 1.4 | Do you run a documented risk assessment? | A STRIDE threat model with 44 threats across nine trust boundaries, each with likelihood, impact, mitigations and residual risk. It is reviewed at the end of every phase and before the first production tenant | In place (documented). Controls Designed | TM §3, `docs/security/README.md` |
| 1.5 | How are changes controlled? | Trunk-based development. Every change is a pull request with CI. Required checks gate `main` through a repository ruleset. Squash merge, no force push, no direct push | In place. The ruleset requires eight checks: `markdown-lint`, `governance`, `secret-scan`, `workflow-lint`, `lint`, `typecheck`, `test` and `build` | Std §12, `CLAUDE.md` Workflow, `docs/HANDOVER.md` |
| 1.6 | How are security decisions recorded? | Architecture Decision Records, an owner-instruction ledger and a threat model with numbered decisions | In place | ADR-0001, `docs/LEDGER.md`, TM §6 |
| 1.7 | Do you map your controls to the Dubai ISR, the UAE IA Standard or the Abu Dhabi standards? | No. Only the ASVS map exists. We do not hold the ISR, IA or Abu Dhabi texts | **Gap.** GOV-02, GOV-11, GOV-14. Work item: the owner's local session obtains the texts, then a map is added beside TM §4 | GOV §6 items 1, 8, 10 |
| 1.8 | How do you handle personal data under the PDPL? | Designed to the PDPL: field encryption for identity and wage data, access logging, UAE-only processing by default, erasure by pseudonymising business records while the audit log holds only identifiers and hashes. PDPL article wording, breach deadlines and the controller or processor role are UNVERIFIED. No data protection officer is appointed and no processor agreement template exists | Designed. **Gap** for DPO, processor agreement and counsel confirmation, GOV-15 and GOV-16 | ADR-0005, S01 §7 row 6, S01 R-37, TM D-14 |
| 1.9 | How is data classified? | Five field classes S0 to S4, mapped to the Dubai classification levels, with a per-tenant classification ceiling that makes the platform apply stricter handling | Draft. The ceiling is Proposed and needs a leader ruling | DC §1 to §4 |
| 1.10 | Is the service accessible? | We build to WCAG 2.2 Level AA. There is no accessibility conformance report. Automated accessibility checks run locally only until staging exists | In place as a standard. **Gap** for the report, GOV-18 | Std §10, `docs/HANDOVER.md` |

## 2. Architecture and data flow

| # | Question | Answer | Status | Source |
| --- | --- | --- | --- | --- |
| 2.1 | Describe the architecture. | A TypeScript modular monolith: NestJS API on Fastify, background workers on BullMQ and Valkey, PostgreSQL, S3-compatible object storage, Keycloak, Gotenberg for document conversion, a React web app and later an Expo mobile app. One deployable, one module per domain, modules talk only through public interfaces | Designed. The API skeleton, web shell and CI are built | ADR-0004, TM §1.1 |
| 2.2 | Provide a data-flow diagram and trust boundaries. | A data-flow diagram with nine named trust boundaries, from the internet edge to supply chain, is in the threat model | In place (document) | TM §1.3, §1.4 |
| 2.3 | How are customers' data separated? | Every tenant-owned table carries `tenant_id` under PostgreSQL row-level security. The tenant is set per transaction after the project and the caller's membership are checked. The runtime database role has no `BYPASSRLS`, owns nothing and has no DDL rights. A fitness test fails any table with a tenant column and no policy. Cross-party separation inside a shared project uses a policy service plus a planned second database layer | **In place** for the foundation tables (`apps/api/drizzle/0000_init.sql`, `apps/api/test/tenant-isolation.integration.test.ts`). Designed for the rest | ADR-0005, TM T-13, T-14, TM D-05 |
| 2.4 | How is access between parties on one project controlled? | Role-based access for actions plus attribute conditions for scope (project, party, discipline, location, record ownership, workflow state, sensitivity, confidentiality tag). Deny by default through one policy service. Object-level checks are applied in the query | Designed. The permission catalogue and its check run in CI | ADR-0005, S01 §3, TM T-02, `scripts/check_permission_catalogue.py` |
| 2.5 | How are untrusted files handled? | Content is sniffed not trusted by extension. Malware scan before a file is usable. Processing in an isolated container with no network egress. User content served from a separate origin. Documents are processed by Gotenberg on an isolated network | Designed | ADR-0007, TM T-19, T-20 |
| 2.6 | How are anonymous and device entry points protected? | Drawing QR codes need sign-in and show nothing anonymously. Every QR token class is stored as a SHA-256 hash. Kiosks and attendance devices use per-device keys with signed requests, two-person enrolment and 60-second revocation | Designed | ADR-0010, TM T-22 to T-26, L-033 |
| 2.7 | How do the web app and API authenticate to each other? | The web app and the API share one origin. A backend-for-frontend holds tokens server-side and the browser gets an HttpOnly session cookie | Designed. ADR-0011 is Proposed | ADR-0011, TM D-03 |
| 2.8 | Where does it run? | Demos on Render and Neon with synthetic data only. Production per client in the UAE on the client's chosen hosting. The AWS design in ADR-0009 is one reference target. The portable interfaces are containers, PostgreSQL with RLS, an S3 API, OIDC, a Redis-protocol store, SMTP and a key-management port | Designed. ADR-0012 pending | L-031, ADR-0009, ADR-0012 (pending) |
| 2.9 | Can a client have dedicated infrastructure? | Yes, always: every client gets its own installation, with its own server, database, object store, identity service and keys. There is no shared server | Designed | L-059, L-060, RULINGS §13 |

## 3. Data residency and sub-processors

| # | Question | Answer | Status | Source |
| --- | --- | --- | --- | --- |
| 3.1 | Where is customer data stored and processed? | Production customer data, backups, logs and files stay in the UAE, on the provider each client chooses. Processing outside the UAE only with explicit tenant opt-in. Demos are not in the UAE and hold synthetic data only | Designed | S01 NFR table (data residency), ADR-0005, L-031 |
| 3.2 | Do backups, logs, keys and email stay in the UAE? | The rule is yes for all of them. The reference AWS design lists the controls: a region-deny policy, no cross-region backup copy, no tenant data in CI, no CDN edge, no third-party error tracker outside the UAE. Email and monitoring are named per deployment | Designed (reference). ADR-0012 pending for per-client hosting | ADR-0009 Residency, TM T-32 |
| 3.3 | Is there support or administrator access from outside the UAE? | The design has no standing access and uses just-in-time, ticketed, recorded break-glass access. It does not state where support staff sit or whether access from outside the UAE is allowed | **Gap.** GOV-08, GOV-21. Work item: a support-access residency rule in ADR-0012 and the contract | TM T-27 |
| 3.4 | Which sub-processors do you use? | See the table below. No formal register exists | **Gap.** GOV-12. Work item: a sub-processor register per deployment, with location and data classes | ADR-0009, ADR-0008, L-031 |
| 3.5 | How do you handle cross-border transfer? | Avoided by UAE-only processing. AI calls outside the UAE are opt-in per tenant with a documented legal basis. The PDPL transfer articles are UNVERIFIED | Designed. UNVERIFIED legal basis | ADR-0005, ADR-0008, S01 §7 row 6, GOV-16 |
| 3.6 | Do push notifications leak data? | No. A push carries only an opaque notification id and a generic title. The app fetches content from the API | Designed | ADR-0009 L5 |
| 3.7 | Can you give a data-location statement per tenant? | Not yet. The facts exist (storage, processing, backups, support access, sub-processors) but are not packaged | **Gap.** GOV-12 | none |
| 3.8 | Do you use customer data for analytics or AI training? | The AI design says customer data is not used for training. A general "no secondary use for any tenant" statement is not written | Designed for AI. **Gap** for the general statement, GOV-03 | ADR-0008, GOV-03 |

### Sub-processor candidates

| Category | Candidate | Data it could touch | Location | Status |
| --- | --- | --- | --- | --- |
| Production hosting | The client's chosen UAE provider | All tenant data | UAE | Decided per client (L-031). Provider list pending (ADR-0012) |
| Demo hosting | Render (application), Neon (PostgreSQL) | Synthetic data only | Not UAE | Decided (L-031) |
| Reference hosting | AWS `me-central-1` (ADR-0009) | All tenant data if chosen | UAE | Reference target, not a commitment |
| Email | Amazon SES in the UAE region (reference), or any SMTP provider in the UAE | Recipient address, message content | UAE | Designed. Provider per deployment |
| Identity | Keycloak, self-hosted | Credentials, identities | Same deployment | Designed, no external vendor (ADR-0004) |
| Push notifications | Expo, FCM and APNs | Opaque id and generic title only | Outside the UAE | Designed (ADR-0009 L5) |
| AI model provider | Anthropic API | Only data a tenant opts in, within the caller's permissions | Residency UNVERIFIED | R5, opt-in (ADR-0008) |
| Source and CI | GitHub | Source code. No tenant data (ADR-0009) | Outside the UAE | In place |
| Error tracker | None outside the UAE. CloudWatch and X-Ray in the reference design | Scrubbed errors | UAE | Designed (ADR-0009) |

## 4. Encryption and key management

| # | Question | Answer | Status | Source |
| --- | --- | --- | --- | --- |
| 4.1 | How is data encrypted in transit? | TLS 1.2 or higher. Security headers including HSTS and a content security policy. Internal services authenticate to each other | Designed | S01 NFR table, Std §7, TM §4.3 (V12) |
| 4.2 | How is data encrypted at rest? | Database and object storage are encrypted at rest. Backups are encrypted with keys held outside the database administrators' control | Designed | S01 NFR table, TM T-15 |
| 4.3 | Is there field-level encryption? | Yes for S3 personal data and S4 wage and financial data (passports, Emirates ID, labour card, wages, bank details), with per-tenant data keys wrapped by a key in the installation's own key store (OpenBao transit). Uniqueness checks use a keyed HMAC blind index, not a plain hash | Designed | ADR-0005, S01 §3.5, TM D-07, TM T-15, S06 R-1 |
| 4.4 | Who holds the keys? | Each installation's own key store (OpenBao transit), behind an isolated crypto port in code. No hardware security module for the pilot. Decrypt rights go to the API and worker roles, not to database administrators | Built. Not yet set up on a client server | TM D-08, TM T-15, ADR-0012 Amendment 1 |
| 4.5 | What is the key lifecycle and rotation policy? | The ciphertext stores a key id and rotation is tested by decrypting old rows. Key purposes are separate (field encryption, audit anchor, job envelope, webhook, QR tag). A written key-management policy and rotation schedule do not exist | Designed for mechanics. **Gap** for the policy document (ASVS 11.1.1, 11.1.2) | TM T-15, T-35 |
| 4.6 | How are passwords stored? | The application does not store passwords. Keycloak does, with an adaptive hash | Designed | Std §7, ADR-0004 |
| 4.7 | How are secrets managed? | Only from environment variables or a secret manager. Never in the repository, images or logs. Production refuses to start with a development default. A scanner runs over the full git history on every pull request | **In place** for the scanner (`secret-scan` job). Designed for the rest | Std §7, `SECURITY.md`, TM T-35 |
| 4.8 | Are FIPS-validated modules used? | Not stated. Industry-validated libraries are required. No FIPS requirement has been decided | **Gap.** Work item: ask the client whether FIPS 140 is required, then decide in ADR-0012 | TM §4.3 (V11) |

## 5. Identity and access management

| # | Question | Answer | Status | Source |
| --- | --- | --- | --- | --- |
| 5.1 | How do users authenticate? | Keycloak with OpenID Connect. Multi-factor authentication is available to everyone and required for admin roles | Designed. A sign-in flow exists in the web shell | S01 NFR table, ADR-0004, `apps/web` (PR #23) |
| 5.2 | Do you support single sign-on with the client's identity provider? | Yes by design, through Keycloak federation (OIDC and SAML). A federated login is linked by issuer and subject, never by email, and the client's IdP cannot set the authentication strength used for approvals | Designed | ADR-0004, TM T-11, T-43, TM D-06 |
| 5.3 | UAE PASS? | Planned for R4 through Keycloak brokering. A government client may want it earlier. Onboarding approval is outside our control | Planned. GOV-17 | S01 §7 row 9, GOV-17 |
| 5.4 | How are sessions managed? | Server-side sessions behind a backend-for-frontend, an HttpOnly cookie, idle timeout 30 minutes, an absolute lifetime of 12 hours (proposed default), five-minute access tokens, refresh rotation with reuse detection, and step-up re-authentication for sensitive actions | Designed. ADR-0011 is Proposed | S01 NFR table, ADR-0011 D5, TM T-01 |
| 5.5 | How is authorisation enforced? | Role-based access control plus attribute-based conditions, deny by default, one policy service. Every route declares its permission and the API refuses to start if one does not. Changes take effect within 60 seconds | Designed. The catalogue check is in CI | ADR-0005, S01 §3.3, S01 R-21, TM ST-03, ST-04 |
| 5.6 | Is there segregation of duties? | Yes where it matters: a person cannot approve their own submission, issue and authorise the same permit, prepare and approve a journal, or submit and approve a payroll file. A two-person minimum applies to payroll approval | Designed | S04 §3.4, S07 §3.3, S06 R-30, TM T-05 |
| 5.7 | How is privileged access to production controlled? | No standing production access. Break-glass is just-in-time, ticketed, time-boxed and recorded. Support "view as" is read-only, needs tenant consent and is audited with both identities. A daily automated check reconciles every such session with a ticket | Designed | TM T-27, TM ST-21 |
| 5.8 | How are joiners, movers and leavers handled? | A tenant administrator suspends users and changes roles, which take effect within 60 seconds. Automated provisioning (SCIM) and a leaver feed from the client are not decided | Designed. **Gap** for SCIM, GOV-25 | S01 §3.3, S01 R-21 |
| 5.9 | Can the client review access? | Not yet in the product: the permissions to view and export the audit log exist, and no screen or route serves them. A periodic access-review report is not specified | Designed. **Gap** for the view, the export and the report | S01 §3.3 (`audit_log:view`, `audit_log:export`) |
| 5.10 | How are API keys controlled? | Shown once, stored hashed, scoped to a tenant and projects, rate-limited and revocable. R2 | Designed | S01 R-30, TM T-08 |
| 5.11 | Are labourers given logins? | No. Labourers are personnel records. Attendance and acknowledgements are recorded through enrolled devices and not by login | Designed | ADR-0005, ADR-0010 D3, S01 R-20 |

## 6. Logging and monitoring

| # | Question | Answer | Status | Source |
| --- | --- | --- | --- | --- |
| 6.1 | What do you log? | Structured JSON logs with timestamp, level, service, message, request id and tenant id. An audit event for every authorisation-relevant action with actor, acting-for, action, record, time in UTC, device and before and after hashes. The audit log holds identifiers and hashes only and **never the client IP**. Client IP appears only in request and access logs (truncated in the access log) and is used only for security and abuse handling | **In place** for application logs (`apps/api/src/platform/logging/`). Designed for the audit module | Std §5, S01 R-12, S01 R-37, TM D-14, DC §4.4 |
| 6.2 | Is sensitive data kept out of logs? | The logger redacts authentication headers, cookies, tokens and a list of sensitive field names. Request bodies are not logged. Database error detail is stripped. A planned test seeds recognisable personal data and fails the build if it appears in any log | **In place** for redaction (`apps/api/src/platform/logging/sensitive-data.ts`). Designed for the canary test | Std §5, TM T-29, TM ST-16 |
| 6.3 | Can the audit log be tampered with? | It is append-only by revoked database privileges. A hash chain per tenant is verified daily. The chain head is anchored daily to a write-once object store. The audit insert runs in the same transaction as the change | Designed | S01 R-11, S01 NFR table, TM T-28, TM D-09 |
| 6.4 | How long are logs kept? | Audit events: the tenant's life plus 10 years after closure (a product default until the legal rule is verified). Demo logs are kept 30 days or less. Production operational-log retention follows the client deployment profile. The client IP in request logs is personal data | Designed for audit and for demo logs. Production operational-log retention follows ADR-0012 (pending) | S01 NFR table, DC §4.4, ADR-0012 (pending) |
| 6.5 | What is monitored and alerted? | Request rate, errors and duration per endpoint, health and readiness endpoints, OpenTelemetry traces, and first alarms on error rate and readiness in the reference design. Security alerting rules are not defined | **In place** for health endpoints. Designed for the rest. **Gap** for security alerts | Std §5, ADR-0009 step 9 |
| 6.6 | Is there 24x7 monitoring or a security operations service? | No. On-call and a security operations process are not defined | **Gap.** Work item: an operations and on-call decision in ADR-0012 | none |
| 6.7 | Can logs go to the client's SIEM? | No. An export permission exists and nothing serves it; streaming to a client SIEM is not specified | Designed. **Gap** for export and streaming, GOV-25 | S01 §3.3, GOV-25 |
| 6.8 | Will the client see operator access to its data? | Operator actions go to a platform audit log held outside operator control, visible to the tenant for access to its data | Designed | TM T-27 |

## 7. Vulnerability management and secure development

| # | Question | Answer | Status | Source |
| --- | --- | --- | --- | --- |
| 7.1 | Describe your secure development lifecycle. | Test-driven development for business logic, strict typing, schema validation at every boundary, a definition of done that includes a security review for auth, multi-tenancy, file upload and external input, and a threat model before any such feature | In place as standards. Controls Designed | Std §3, §6, §7, §14 |
| 7.2 | Who writes and reviews code? | Code is written by AI worker sessions under the leading session's briefs and reviewed against the standards, with an independent reviewer for large changes. There is no separate human security reviewer yet | In place (process). **Gap** for human security review before production, work item: add it to the Phase 6 exit criteria | ADR-0002, `docs/HANDOVER.md` |
| 7.3 | Which automated scans run? | On every pull request: ESLint and type checks, tests, dependency audit failing on high or critical issues, dependency review, an SBOM in CycloneDX format, an image scan of the development stack, workflow linting with actionlint and zizmor, and a secret scan of the full history. CodeQL runs on pull requests and weekly | **In place** | `.github/workflows/ci.yml`, `.github/workflows/codeql.yml` |
| 7.4 | How are dependencies kept current? | Dependabot updates GitHub Actions and the Docker Compose images weekly. npm packages are covered by the audit job but are not under Dependabot version updates | **In place** for two ecosystems. **Gap** for npm, work item: add the `npm` ecosystem to `.github/dependabot.yml` | `.github/dependabot.yml` |
| 7.5 | How is the supply chain protected? | Frozen lockfile in every job, GitHub Actions pinned to commit SHAs, least-privilege workflow permissions, SBOM. Planned: install scripts disabled with an allow-list, a release-age cooldown for new package versions, release provenance. Base images are pinned by digest | In place, except what is listed as planned | `ci.yml`, TM T-34 |
| 7.6 | Do you do penetration testing? | An annual third-party penetration test and one before go-live are planned. The scope list for the first test exists. No test has been done and no report exists | Planned. **Gap** for a report, GOV-22 | S01 NFR table, TM §5.3 |
| 7.7 | Can the client test or audit you? | Not defined. No customer audit-right procedure or client-run test rules exist | **Gap.** GOV-22. Work item: a customer audit and test procedure and a shareable executive summary | GOV-22 |
| 7.8 | How do you receive vulnerability reports? | Privately through GitHub private vulnerability reporting. Acknowledgement within 3 business days | In place | `SECURITY.md` |
| 7.9 | What are your fix timelines? | Not defined | **Gap.** GOV-25. Work item: severity-based fix targets in a vulnerability management policy | none |
| 7.10 | How are environments separated? | Local, staging and production are separate. Staging and CI use synthetic data only. Production data never enters a workflow | Designed | ADR-0009 Residency, L-031 |
| 7.11 | What automated security tests exist? | A row-level security fitness test and tenant-isolation tests run in CI today. The threat model plans 25 security tests in all (the first extends the fitness test), including cross-tenant, authorisation matrix, object-level access, jobs, caches, files, QR, devices, audit, signatures, exports and log canaries | **In place** for the first two. Designed for the rest | `apps/api/test/tenant-isolation.integration.test.ts`, TM §5.1 |

## 8. Backup, disaster recovery and business continuity

| # | Question | Answer | Status | Source |
| --- | --- | --- | --- | --- |
| 8.1 | How is data backed up? | Daily full backup plus continuous write-ahead logs, and object storage versioning. In the reference design: point-in-time recovery with 14 days' retention and a daily snapshot into a locked vault, copied to a separate account in the same region. Per-client design follows ADR-0012 | Designed (reference) | S01 NFR table, ADR-0009 Backups |
| 8.2 | What are your recovery objectives? | Recovery point 15 minutes or less and recovery time 4 hours or less. These are targets, not yet measured | Planned. The first restore drill is a staging step | S01 NFR table, ADR-0009 |
| 8.3 | How often is restore tested? | A restore drill each quarter, with measured recovery point and time recorded. None has run yet | Planned. **Gap** for evidence | S01 NFR table, ADR-0009 |
| 8.4 | What happens if the whole region is lost? | In the AWS reference design the pilot accepts a single region and cross-region copies are forbidden for residency, so recovery inside the UAE is not possible. Per-client hosting may offer a second in-country site. This is not decided | **Gap.** GOV-21. Work item: an in-country disaster recovery option in ADR-0012, and the owner's answer to the single-region question | ADR-0009 L1, GOV-21 |
| 8.5 | Are backups protected from tampering? | In the reference design backups use a locked vault and a separate backup account. Write-once storage is used for legal-hold evidence and the audit anchor | Designed | ADR-0009, TM T-21, T-44 |
| 8.6 | Can one tenant be restored without affecting others? | Each client has its own installation, so a restore touches that client only. After any restore the audit chain is to be verified against the latest anchor. The anchors are not built yet | Designed | L-059, TM T-44, TM ST-25 |
| 8.7 | What is your availability target? | 99.9% monthly for the API and web, excluding announced maintenance of up to 4 hours a month. A target, not a contractual SLA | Planned | S01 NFR table |
| 8.8 | Do you have a business continuity plan? | No documented plan | **Gap.** Work item: a business continuity and disaster recovery plan before the first production tenant | none |
| 8.9 | How does a client get its data back or have it deleted? | Not specified. An export of all tenant data and a deletion certificate are not designed. Retention and legal hold are | **Gap.** GOV-25. Work item: an exit export and deletion procedure in spec 01 and ADR-0012 | S01 R-16, GOV-25 |

## 9. Incident response

| # | Question | Answer | Status | Source |
| --- | --- | --- | --- | --- |
| 9.1 | Do you have an incident response plan? | No written plan or runbook. The pieces that a plan will use exist: correlation ids on every request and log line, stable error codes, a tamper-evident audit log and per-tenant scoping. A breach detection and notification process is a stated requirement, "documented and tested before go-live" | **Gap.** GOV-23. Work item: an incident response runbook with a tenant-notification step, a severity scale and a contact path | Std §5, S01 NFR table (data protection) |
| 9.2 | How quickly do you notify a client? | Not defined. PDPL breach-notification wording and deadlines are UNVERIFIED and client contracts may set hours | **Gap.** GOV-16, GOV-23. Work item: set target hours when a contract names them | S01 §7 row 6 |
| 9.3 | How do people report an incident to you? | Private vulnerability reporting for security issues. No 24x7 incident line | In place for reports. **Gap** for a client incident contact | `SECURITY.md` |
| 9.4 | Can you investigate after an incident? | Designed for it: request and tenant ids in every log, immutable audit events with actor, device and time, and operator access logged outside operator control | Designed | Std §5, S01 R-12, TM T-27, T-28 |
| 9.5 | Do you run post-incident reviews? | Every bug fix must start with a failing test that reproduces it. A post-incident review process is not defined | Designed for fixes. **Gap** for reviews | Std §5 |
| 9.6 | Is there a tested leaked-secret procedure? | Std §7 requires an immediate rotation. A tested runbook is planned and a lost-device drill is listed before go-live | Planned | Std §7, TM §5.2 |

## 10. Personnel security

| # | Question | Answer | Status | Source |
| --- | --- | --- | --- | --- |
| 10.1 | Are staff screened? | No policy exists. Clients may ask about screening and UAE-based support | **Gap.** GOV-24. Work item: a staffing and screening policy before any staff have production access | GOV-24, TM T-27 |
| 10.2 | Is there security awareness training? | Not defined | **Gap.** Work item: part of the ISMS policy set | none |
| 10.3 | Do staff sign confidentiality agreements? | Not defined | **Gap.** Work item: part of the staffing policy | none |
| 10.4 | How is staff access to client data limited? | No standing production access. Just-in-time, ticketed, recorded break-glass. Separate roles for database administration, key administration and deployment. A documented insider-access policy is listed as required | Designed. **Gap** for the policy document | TM T-27 |
| 10.5 | Does the development process touch client data? | No. Development and CI use synthetic data only. AI worker sessions never receive production data | Designed | ADR-0009 Residency, L-031 |
| 10.6 | Is a UAE national required to lead the security function? | A news item says the Dubai ISR requires it. UNVERIFIED. Not confirmed on an official page | **Gap.** GOV-24 | GOV-24 |
| 10.7 | Endpoint and remote-working controls? | Not defined | **Gap.** Work item: part of the ISMS policy set | none |

## 11. Certifications and attestations

| # | Question | Answer | Status | Source |
| --- | --- | --- | --- | --- |
| 11.1 | Do you hold ISO/IEC 27001, 27017, 27018 or SOC 2 Type II? | No. None is held and no plan, budget or date exists. ISO/IEC 27001 is the likely first step because DESC acknowledges it | **Gap.** GOV-20. Work item: a certification plan and budget (an owner decision) | GOV-01, GOV-20 |
| 11.2 | Are you DESC certified or compliant with the DESC CSP Security Standard? | No. Whether the standard applies to a SaaS vendor on a certified host, or only to the host, is UNVERIFIED and needs counsel and DESC. The host's certificate belongs to the host and its validity is UNVERIFIED | **Gap.** GOV-01. Work item: choose hosts that hold the certificate and ask the client's procurement team | GOV-01, `docs/research/hosting-provider-matrix.md` |
| 11.3 | Do you have a penetration test report? | No. The first test is planned for Phase 6 | **Gap.** GOV-22 | TM §5.3 |
| 11.4 | Do you have an accessibility conformance report? | No | **Gap.** GOV-18 | GOV-18 |
| 11.5 | Are you registered as a government supplier? | No. Registration (for example RTA prequalification above AED 1 million) is a process we have not started | **Gap.** GOV-09. Work item: a supplier-registration checklist in the roadmap | GOV-09 |
| 11.6 | Any security self-assessment against ASVS? | The ASVS 5.0.0 control map exists and is a design baseline. It is not an assessment of a running system | Designed | TM §4 |

## 12. Customer rights and contract topics

| # | Question | Answer | Status | Source |
| --- | --- | --- | --- | --- |
| 12.1 | Intended-purpose use of government data | We would accept a clause that tenant data is used only for the intended purpose. The product has no analytics or training on tenant content in its design, but the statement is not written | **Gap.** GOV-03. Work item: one-line statements in ADR-0005 and ADR-0008 | GOV-03 |
| 12.2 | Audit rights and customer-run tests | Not defined | **Gap.** GOV-22 | GOV-22 |
| 12.3 | Exit, data return and escrow or continuity terms | Not defined | **Gap.** GOV-25 | GOV-25 |
| 12.4 | Arabic language | The UI and official outputs are bilingual English and Arabic for R1. Email, push text, PDF exports and Arabic contract or support documents are not stated | Designed. **Gap** for the listed items, GOV-19 | S01 R-32, GOV-19 |
| 12.5 | Liability, insurance and SLA terms | Not decided. A business and legal matter | **Gap.** Counsel and owner | GOV §7 question 4 |

## 13. Prioritised gap list

Ranking weighs how early a gap blocks a government deal and how costly it is to add late. It follows `docs/security/government-compliance.md` §5. P1 means it can stop a tender or a pilot. The leader decides the order.

| Rank | Priority | Gap | GOV | Work item that closes it | Needs |
| --- | --- | --- | --- | --- | --- |
| 1 | P1 | In-country disaster recovery and region loss (8.4) | GOV-21, GOV-08 | ADR-0012: a second in-country site option per client, and the owner's single-region answer | Leader, owner |
| 2 | P1 | DESC position and certifications (11.1, 11.2) | GOV-01, GOV-20 | Decide whether we need our own DESC or ISO 27001 certificate or rely on the host. Ask the client early. Budget and date | Leader, owner, counsel |
| 3 | P1 | Primary texts not held: Dubai ISR, Digital Dubai cloud policy, Abu Dhabi standards, UAE IA Standard (1.7) | GOV-02, GOV-06, GOV-11, GOV-14 | The owner's local session fetches them with a browser (GOV §6). Then add control maps beside TM §4 | Owner's local session |
| 4 | P1 | Tenant classification label and the refusal of Secret data (1.9) | GOV-04, GOV-11 | Amend spec 01 §3.5 and ADR-0005 with DC §3. Add the onboarding rule and a contract clause | Leader |
| 5 | P1 | Incident response plan, notification step and contact path (9.1 to 9.3) | GOV-23, GOV-16 | An incident runbook with severity scale, tenant notification and a contact. Target hours when a contract names them | Leader |
| 6 | P1 | Sub-processor register and a per-tenant data-location statement (3.4, 3.7) | GOV-12 | A register per deployment and a one-page statement per tenant | Leader |
| 7 | P1 | Support-access residency and personnel screening (3.3, 10.1, 10.3, 10.6) | GOV-08, GOV-21, GOV-24 | A staffing and screening policy, and a support-access rule in ADR-0012 and the contract. Confirm the ISR clause first | Leader, counsel |
| 8 | P2 | No written "intended purpose only" statement (3.8, 12.1) | GOV-03 | State no secondary use, analytics or training on tenant content in ADR-0005 and ADR-0008 | Leader |
| 9 | P2 | Penetration test, customer audit rights and a shareable summary (7.6, 7.7, 11.3) | GOV-22 | Run the Phase 6 test. Write an audit and test procedure and an executive summary template | Leader |
| 10 | P2 | Exit export, deletion certificate and continuity terms (8.9, 12.3) | GOV-25 | An exit export of all tenant data and a deletion procedure in spec 01 and ADR-0012 | Leader |
| 11 | P2 | PDPL role, data protection officer and processor agreement (1.8) | GOV-15, GOV-16 | Counsel confirms the role and exemptions. Keep PDPL controls on for government tenants. Draft the agreement | Counsel |
| 12 | P2 | ISMS policy set and key-management policy (1.2, 4.5, 10.2, 10.7) | GOV-02, GOV-20 | Write the access, supplier, asset, training and key-management policies when the certification path is chosen | Leader |
| 13 | P2 | Business continuity plan and restore evidence (8.3, 8.8) | GOV-21 | A continuity plan, and run the first restore drill with a drill report | Leader |
| 14 | P2 | Client SIEM streaming, SCIM and fix timelines (6.7, 5.8, 7.9) | GOV-25 | Specify audit streaming, provisioning and severity-based fix targets | Leader |
| 15 | P2 | Early UAE PASS and client single sign-on (5.3) | GOV-17, GOV-25 | Start UAE PASS onboarding early because approval is a gate we do not control | Owner, leader |
| 16 | P3 | Security alert rules and on-call (6.5, 6.6). Production log retention is set per deployment profile | none | Set alert rules and on-call in ADR-0012 and the operations runbook | Leader |
| 17 | P3 | Dependabot for npm and a human security review before production (7.2, 7.4) | none | Add the `npm` ecosystem to `.github/dependabot.yml`. Add a human security review to the Phase 6 exit | Leader |
| 18 | P3 | Accessibility conformance report (1.10, 11.4) | GOV-18 | Move axe and Playwright checks into CI once staging exists, then write the report | Leader |
| 19 | P3 | Arabic coverage of email, push text, PDF exports and support documents (12.4) | GOV-19 | Add to spec 01 R-32 scope and check each channel | Leader |
| 20 | P3 | Government supplier registration (11.5) | GOV-09 | A supplier-registration checklist and timeline in the roadmap | Owner |
| 21 | P3 | FIPS requirement for cryptographic modules (4.8) | none | Ask the client, then decide in ADR-0012 | Leader |
| 22 | P3 | Liability, insurance and SLA terms (12.5) | none | A business and legal decision | Owner, counsel |

## 14. Sources

Every answer cites a document in this repository. The facts about government requirements come from `docs/security/government-compliance.md`, whose sources and blocked pages are listed there and in `docs/security/data-classification.md` §6. No new external source was used for this pack.
