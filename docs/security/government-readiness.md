# Government-client readiness: GOV-01 to GOV-25

**Status:** 2 January 2027, checked against `main` `702fa178`. **No item here is claimed as met.** What an official source asks, and how sure we are of it, stays on [government-compliance.md](government-compliance.md): each row there names its source and says VERIFIED or UNVERIFIED. This page says only what the product does about it.

- **Test:** an automated test shows the part named, and no more than that part.
- **In place:** it is there; no test shows it.
- **Missing:** it is not there.
- **Outside the code:** a process, a contract, counsel or the owner decides it.

## 1. Item by item

| Item | What the product does today | Proof | Missing |
| --- | --- | --- | --- |
| GOV-01 DESC cloud standard | Runs in containers on the host the client chooses | In place: `infra/helm/pm-platform/README.md` | Outside the code: a DESC-certified host, and whether we need our own certificate |
| GOV-02 ISR | Nothing ISR-specific | none | Outside the code: obtain the text. Missing: a control map beside the threat model |
| GOV-03 intended use only | Sends tenant content to no analytics or AI service. The product has no analytics. The assistant exists, but only a test model is connected to it: nothing outside is called. Production refuses console telemetry | Test, telemetry setting only: `apps/api/src/config/telemetry-config.test.ts` | A written "no secondary use" clause (contract and ADR) |
| GOV-04 Dubai data classes | Field classes S1 to S4 and a proposed mapping | In place: `docs/security/data-classification.md` | A classification label per installation and a rule refusing "Secret" data |
| GOV-05 Dubai data law | Nothing beyond the general access rules | none | Outside the code: counsel |
| GOV-06 Digital Dubai policies | Nothing specific | none | Outside the code: the cloud policy is not published |
| GOV-07 DEWA self-assessment | A supplier security pack, draft | In place: `docs/security/supplier-security-pack.md` | An annual self-assessment with evidence |
| GOV-08 data stays in the UAE | The chart refuses to open outbound traffic to any address unless told to; each client has its own installation | Test, chart rule only: `scripts/tests/check_helm_chart.py` | A statement per installation of where database, files, backups, logs, mail and support access are |
| GOV-09 RTA registration | Not a product matter | none | Outside the code: owner |
| GOV-10 DGE naming | Documents say DGE | In place: `docs/security/government-compliance.md` | Nothing in the product |
| GOV-11 Abu Dhabi standards | Nothing specific | none | Outside the code: obtain the texts. A "Restricted" label would come with GOV-04 |
| GOV-12 cloud security policy | Telemetry and outbound traffic are set per installation. The assistant is locked off unless the installation says its client is commercial (`AI_CLIENT_SECTOR`, unset means government); a government client cannot switch it on (RULINGS §8) | Test: `apps/api/test/ai/assistant/assistant.settings.session.integration.test.ts` for the lock, `scripts/tests/check_helm_chart.py` for the chart rule | Data-location statement and sub-processor register |
| GOV-13 third-party policy | Images are listed, scanned and exceptions expire | Test of the exception rule: `scripts/tests/test_ci_scripts.py`. In place: the `sbom`, `images` and `dependency-audit` jobs of `.github/workflows/ci.yml` | Signed images; a supplier evidence pack |
| GOV-14 IA Regulation | Tamper-evident audit log | Test: `apps/api/test/audit-log.tamper.integration.test.ts`, `apps/api/test/audit-verification.integration.test.ts` | A control map (T6); an exit plan (GOV-25) |
| GOV-15 PDPL stays on | Person data is encrypted with keys of its own, with rotation; tenants are walled off in the database | Test: `apps/api/test/key-rotation.integration.test.ts`, `apps/api/test/tenant-isolation.rls-fitness.integration.test.ts` | Outside the code: processor terms. Erasure against the 10-year audit log is a counsel question |
| GOV-16 transfer and breach | TLS is required to database, queue and storage in production | Test: `apps/api/src/config/transport-security.test.ts` | Breach notification: [runbook](../runbooks/security-incident.md), no hours set |
| GOV-17 UAE PASS | Not there | none | Missing: planned for R4; onboarding needs a UAE trade licence |
| GOV-18 accessibility | Browser tests run axe with the WCAG 2.2 AA rules on the screens they visit | Test, visited screens only: `apps/web/e2e/support.ts`, `.github/workflows/web-e2e.yml` | A conformance report; checks by hand with a screen reader |
| GOV-19 Arabic | Every screen text has an English and an Arabic entry; stamps carry Arabic | Test: `apps/web/src/i18n/locale-parity.test.ts`, `apps/api/test/document-arabic-marks.integration.test.ts` | Arabic mail texts and exports are not checked as a whole; a reading by a person |
| GOV-20 certifications | None held | none | Outside the code: owner decides budget and date |
| GOV-21 residency | As GOV-08 | Test, chart rule only: `scripts/tests/check_helm_chart.py` | Backups and a second site in the UAE; restore is not yet drilled |
| GOV-22 penetration test and audit | None done | none | Outside the code: a test by a third party; an audit procedure |
| GOV-23 incident reporting | A request has an id that its log lines carry; sessions can be ended from the identity provider | Test: `apps/api/test/auth-session.backchannel.http.test.ts`. In place: [runbook](../runbooks/security-incident.md), never exercised | Hours to notify, a contact, security alerts |
| GOV-24 personnel | Nothing | none | Outside the code: owner |
| GOV-25 sign-on, MFA, audit export, exit | Signing asks for a second factor, fresh and from the same session. Keycloak can federate | Test, signing only: `apps/api/src/modules/signatures/domain/commit-checks.test.ts`, `apps/api/test/auth-session.step-up.http.test.ts` | See below |

## 2. What is left, by who can do it

**Product, each a slice of its own** (none is small):

1. Audit log view and export. The permission `audit_log:export` is in the catalogue and no route serves it (GOV-25).
2. Export of all of a client's data, and a deletion certificate (GOV-25, GOV-14).
3. A second factor at every sign-in as a setting of the installation. Today the password alone signs in (GOV-25).
4. Sign-on through the client's identity provider, set up and tested (GOV-25).
5. Classification label per installation, refusing "Secret" (GOV-04, GOV-11).
6. Backups with a second site in the UAE, and a drilled restore (GOV-21). The drill is the next hardening lane.
7. Signed images and security alerts (GOV-13, GOV-23).
8. UAE PASS (GOV-17).

**Writing, no code:** data-location statement and sub-processor register (GOV-08, GOV-12); no-secondary-use clause (GOV-03); control maps (GOV-02, GOV-14); self-assessment, audit procedure, accessibility report (GOV-07, GOV-22, GOV-18).

**Owner or counsel:** GOV-01, GOV-05, GOV-06, GOV-09, GOV-16 hours, GOV-20, GOV-22 test, GOV-24.
