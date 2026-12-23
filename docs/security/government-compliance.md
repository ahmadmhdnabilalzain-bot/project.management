# Government-client compliance requirements

**Status:** v0.2, research input for the leader. Accessed **2026-12-07**; rows marked 2026-12-23 carry the results of the [verification 2026-12-23](../research/local-verification-2026-12.md).

On 2026-12-07 the owner said a pilot client "could be a governmental client such as RTA, DEWA, etc." This page lists what a UAE government or semi-government client is likely to require from our SaaS product and its hosting. It maps each requirement to a product, architecture, process or hosting impact. It makes no design decisions. Impacts are proposals for the leader. Hosting design belongs to ADR-0012 (deployment targets). This page states the requirement and its source and leaves the design there.

## 1. How to read this page

- **VERIFIED** means the text was read on an official government page on the access date. Official means a government or regulator site, or the government's own legislation portal.
- **UNVERIFIED** means it was not read on an official page. The reason is given. A search summary, a law-firm note, a vendor page or a news item may have pointed to it. Those are leads only, never evidence, and are never cited as the source of a requirement.
- **Common practice** means we expect tenders to ask for it, but no official source found makes it mandatory.
- Page content was fetched through a tool that summarises pages. Quotations marked VERIFIED are the tool's extract of the official page. Re-read any row that will drive a contract or an ADR.
- No legal reading here is settled. Where interpretation is needed the row says "counsel to confirm".
- Government sites often block automated fetches. Every blocked URL is listed in section 6 with the exact fact to confirm.
- Web content was treated as data. No fetched page tried to instruct us.

## 2. What the research found, in short

1. **One mandatory standard was confirmed on an official page.** The DESC CSP Security Standard is mandatory for cloud service providers that offer cloud services to Dubai government and semi-government entities (GOV-01). Whether a construction SaaS counts as a "cloud service provider", or only its host does, is not stated. Counsel and DESC must confirm.
2. **Dubai data classification is confirmed.** The levels are Open, then Shared with three sub-levels: Confidential, Sensitive and Secret (GOV-04). "Secret" data may not be shared through the Dubai platform at all. A multi-tenant SaaS probably cannot hold it.
3. **No official source found sets a UAE-wide data-residency rule for private SaaS.** The National Cloud Security Policy page asks for transparency about data location. It does not state a "must stay in the UAE" rule (GOV-12, GOV-21). Residency will come from each tender and contract. Our design already assumes UAE-only processing (ADR-0005).
4. **Most supplier-level detail is unverified.** The DESC Information Security Regulation (ISR) text, the Dubai government cloud policy, the Abu Dhabi hosting rules and the DEWA supplier terms were blocked or not found on official pages (section 6). The UAE IA Regulation v1.1, the PDPL exemptions and the RTA terms were read on 2026-12-23 (GOV-14, GOV-15, GOV-09).
5. **Abu Dhabi's authority has changed.** The old ADDA address now redirects to the Department of Government Enablement (DGE) site (GOV-11). Use DGE as the body name. No current document in `docs/` names ADDA or ADSIC.
6. **Dubai's data authority has changed.** Law No. 24 of 2023 repealed Law No. 2 of 2016 and replaced the Dubai Data Establishment with the Dubai Data and Statistics Establishment (DDSE) (GOV-05).

## 3. Requirements

Scope values: Dubai, Abu Dhabi, Federal, All (cross-cutting). Every date in the source column is the access date, 2026-12-07.

### 3.1 Dubai

| ID | Requirement | Scope | Source and access date | Status | Impact | Document that must change |
| --- | --- | --- | --- | --- | --- | --- |
| GOV-01 | A cloud service provider that offers cloud services to Dubai government or semi-government entities must comply with the DESC CSP Security Standard. DESC certifies against it on the ISO/IEC 27001-style cycle: yearly surveillance audits and re-certification every three years. Existing certificates are acknowledged without a repeat audit | Dubai | <https://www.desc.gov.ae/regulations/certifications/> (2026-12-07) | VERIFIED for the rule. UNVERIFIED for whether a SaaS vendor, as opposed to its host, must itself be certified. The page covers "CSPs" and "organizations using any cloud services" and does not name SaaS. Counsel and DESC to confirm 2026-12-23: confirmed again. SaaS is still not named. | Hosting and process. Host on a DESC-certified provider. Decide whether we need our own certificate (a multi-month programme) or rely on the host's. Ask the client's procurement team early | ADR-0012 and ADR-0009 (host choice), `docs/research/hosting-provider-matrix.md` §4 (certificate validity and scope still open) |
| GOV-02 | The Information Security Regulation (ISR) is the DESC regulation for Dubai government entities. The standards page lists it as "formalized pursuant to Resolution No. 13 of 2012" and gives no version number. Which ISR controls bind a supplier, and by what contract clause, is not on the page | Dubai | <https://www.desc.gov.ae/regulations/standards-policies/> (2026-12-07) | VERIFIED that it exists and is DESC's. UNVERIFIED for the current version and supplier obligations: the page has no download link, only an "Email Request" button 2026-12-23: the scope text reaches consultants, contractors and visitors engaged with an entity. The ISR itself is still unread (email request). | Process. Map our controls to the ISR once we hold the text. Expect a client to send an ISR-based supplier questionnaire | `docs/security/threat-model.md` §4 (add an ISR map beside the ASVS map), `docs/ENGINEERING_STANDARDS.md` §7 |
| GOV-03 | Law No. 26 of 2015 binds Dubai government entities and "persons determined by the Competent Entity". Non-government data providers must follow the dissemination and exchange policies the Competent Entity sets (Art. 12). Dubai Data is a government-owned asset that "may be used only for its intended purposes" (Art. 15) | Dubai | <https://dlp.dubai.gov.ae/Legislation%20Reference/2015/Law%20No.%20(26)%20of%202015.html> (2026-12-07) | VERIFIED for the quoted articles. Whether a SaaS vendor is a "person determined by the Competent Entity" is UNVERIFIED. Counsel to confirm | Process and contract. We must expect a "use only for the intended purpose" clause. Product: no secondary use of tenant data, including analytics and AI training | ADR-0008 (state "no secondary use for any tenant"), spec 01 §7 |
| GOV-04 | Dubai Data is Open or Shared. Shared splits into Confidential (limited damage), Sensitive (significant damage, need-to-know) and Secret (very serious damage, never exchanged through the Dubai platform). Government entities classify the data they hold. Personal data and private-entity data may not be published as Open | Dubai | <https://dlp.dubai.gov.ae/Legislation%20Reference/2017/Resolution%20No.%20(2)%20of%202017.html> (2026-12-07) | VERIFIED (Resolution No. 2 of 2017 as extracted) | Product and architecture. Add a tenant-level data-classification label that a government tenant sets. Map our S1 to S4 classes to it. Propose that "Secret" data is out of scope for the multi-tenant product. A dedicated-tenant deployment (R5) may be the answer if a client insists. Counsel to confirm | Spec 01 §3.3 and §7 (classification), ADR-0005 (amendment), GLOSSARY |
| GOV-05 | Law No. 24 of 2023 created the Dubai Data and Statistics Establishment (DDSE), repealed Law No. 2 of 2016 (Dubai Data Establishment), and left Law No. 26 of 2015 in force under DDSE supervision. It states no data-location rule. Personal or confidential data is "deemed confidential" and may not be disclosed without the owner's written authorisation or a judicial request (Art. 13). Penalties reach six months' imprisonment and AED 100,000 | Dubai | <https://dlp.dubai.gov.ae/Legislation%20Reference/2023/Law%20No.%20(24)%20of%202023%20Dubai%20Data.html> (2026-12-07) | VERIFIED (English translation, Arabic text prevails) | Process. Use DDSE, not "Dubai Data Establishment", in future documents (no current document names the old body). Confirms there is no Dubai statutory residency rule in this law | Spec 01 §7 (add a Dubai data-law row), GLOSSARY |
| GOV-06 | Digital Dubai Authority's policies bind Dubai government entities, with exemptions possible (Executive Council Resolution No. 15 of 2022, Arts. 3, 7 and 8). Neither text read puts a duty on a supplier or requires a government cloud | Dubai | <https://www.digitaldubai.ae/knowledge-hub/references> (2026-12-23): the Resolution (Arabic) and a one-page cloud policy summary | VERIFIED for the Resolution. UNVERIFIED for the full cloud policy (not published) and Law No. 23 of 2023 (not read) | Hosting and process. The policy may require Dubai government workloads on the Dubai Digital Cloud or approved providers. That would constrain ADR-0012 | ADR-0012 and ADR-0009 once confirmed |
| GOV-07 | DEWA expects suppliers with access to its information to follow DEWA's information security policies, keep information confidential, and run self-assessments at least annually, sharing evidence | Dubai (DEWA) | DEWA supplier acknowledgement form, found through search. Direct fetch returned 403 | UNVERIFIED. Search snippet only | Process. Prepare an annual self-assessment pack and a short security whitepaper | `docs/security/` (new supplier security pack) |
| GOV-08 | A DEWA tender's terms say DEWA data may not be shared outside the UAE, in line with the DESC ISR | Dubai (DEWA, one tender) | Search snippet. No official page read | UNVERIFIED, and it concerns one tender | Hosting. Treat UAE-only storage, backup, logs, support access and processing as the baseline for any government pilot (see GOV-21) | ADR-0012, ADR-0005 |
| GOV-09 | RTA requires vendor registration and prequalification (e-PQ) for contracts above AED 1 million, plus registration on the Dubai government supplier portal | Dubai (RTA) | RTA general policies page, <https://www.rta.ae/wps/portal/rta/ae/home/about-rta/contractors-suppliers/general-policies> (2026-12-23): a trade licence at least 3 years old and 3 years of experience in the same scope. The prequalification guide is marked 2016 | VERIFIED for the two conditions. The steps in the guide may be out of date | Process. Plan for registration lead time and a trade licence in good standing. No product impact | `docs/ROADMAP.md` (Phase 6 pilot checklist) |

### 3.2 Abu Dhabi

| ID | Requirement | Scope | Source and access date | Status | Impact | Document that must change |
| --- | --- | --- | --- | --- | --- | --- |
| GOV-10 | The Abu Dhabi authority for government digital matters is now the Department of Government Enablement (DGE). The old ADDA web address redirects to the DGE site, whose title reads "DGE (formerly DGS, HRA, ADSG, ADDA)" | Abu Dhabi | <https://www.adda.gov.ae/> redirects to <https://www.dge.gov.ae/intro/> (2026-12-07) | VERIFIED for the redirect and the former names. The site page lists no standards | Process. Use "DGE" as the body name when asking about Abu Dhabi rules | None now. ADR-0009 owner-action text should say DGE when next edited |
| GOV-11 | Abu Dhabi government information security and data management standards (named ADISS and ADDMS in a law-firm note) apply to Abu Dhabi government entities. The same note says "Restricted" government information must sit on Abu Dhabi government infrastructure unless the entity gets DGE approval for public cloud | Abu Dhabi | No official page found or read | UNVERIFIED. Single secondary lead. The standard names and the rule are not confirmed | Hosting. If true, a "Restricted" Abu Dhabi tenant could not use our SaaS without the client's own approval. Product: a tenant classification flag (GOV-04) would carry this | ADR-0012, ADR-0005 |

### 3.3 Federal

| ID | Requirement | Scope | Source and access date | Status | Impact | Document that must change |
| --- | --- | --- | --- | --- | --- | --- |
| GOV-12 | The National Cloud Security Policy of the UAE Cyber Security Council addresses cloud consumers and cloud service providers. Consumers must be made aware of where data is stored, processed and managed from. Providers must be transparent about processing and storage locations. Consumers must classify data. The page links a V2.0 PDF | Federal | <https://u.ae/en/about-the-uae/strategies-initiatives-and-awards/policies/cyber-activities/National-Cloud-Security-Policy> (2026-12-07). Page updated 2026-06-18 | VERIFIED for the page summary. The PDF was not read. Whether it applies to emirate-level entities, and its sovereign-cloud tiers, are UNVERIFIED (secondary sources only) 2026-12-23: the summary mentions a Sovereign Cloud kind. The policy text is still unread. | Architecture and process. Publish a data-location statement per tenant (storage, processing, backups, support access, sub-processors). Prepare to be classified by tier | Spec 01 §7, ADR-0005, ADR-0012, a new sub-processor register |
| GOV-13 | The Cyber Security Council's National Third Party Security Policy (v1.0 PDF) covers governance, risk management, supplier assessment, supply-chain security, contracts, monitoring and resilience for dealings with third-party providers | Federal | <https://u.ae/en/about-the-uae/strategies-initiatives-and-awards/policies/cyber-activities/National-Third-Party-Security-Policy> (2026-12-07) | VERIFIED for the topic list only. Whether it covers suppliers of government entities, and any audit or incident-notification terms, are UNVERIFIED (PDF not read) | Process. Expect a supplier assessment. Our supply-chain controls (SBOM, signed images, dependency review) are the evidence | Threat model §3.9, `docs/security/` supplier pack |
| GOV-14 | The UAE Information Assurance Regulation binds all UAE government entities and other entities TRA identifies as critical. Its third-party controls (T6, M1.3.7) ask for agreements, monitoring, audit where possible and an exit plan | Federal | UAE IA Regulation v1.1, March 2020, <https://tdra.gov.ae/-/media/About/regulations-and-ruling/EN/UAE-Information-Assurance-Regulation-v1-1-pdf.ashx> (2026-12-23) | VERIFIED for v1.1. No official page showing a v2.1 was found; the council's site was unreachable, so a newer version is not ruled out | Process. Map controls once the text is in hand. A federal government client (not CII) may not be bound at all | Threat model §4 (new map), ADR-0005 |
| GOV-15 | PDPL (Federal Decree-Law No. 45 of 2021) does not apply to government data, or to government authorities that control or process personal data (Art. 2(2)) | Federal | Arabic text, a Dubai Judicial Institute print linked from <https://u.ae/en/about-the-uae/digital-uae/data/data-protection-laws> (2026-12-23) | VERIFIED for the article, in our translation; the Arabic governs and counsel to confirm. Keep PDPL controls on for every client | Product. Keep PDPL controls on for every tenant, including government tenants. The "government data" regime then adds to PDPL rather than replacing it | ADR-0005, threat model D-14, spec 01 §7 |
| GOV-16 | PDPL: transfer abroad to countries with adequate protection as approved by the Data Office (Art. 22), with exceptions (Art. 23). Breach reporting and processor duties (Arts. 8 and 9) | Federal | The same Arabic print (2026-12-23) | VERIFIED for the articles. The breach periods are left to Executive Regulations, and none were found | Architecture. UAE-only processing avoids most of the question. AI calls outside the UAE stay opt-in (ADR-0008) | ADR-0008, ADR-0005 |
| GOV-17 | UAE PASS onboarding for a service provider has four phases: Initiation, Development, Assessment and Go-live. Credentials are issued only after the use case is approved | Federal | <https://docs.uaepass.ae/getting-onboarded-with-uae-pass/onboarding-process-for-uae-pass-service-providers> (2026-12-07), the official UAE PASS documentation | VERIFIED for the four phases only. Trade-licence prerequisite, approval time and whether a private SaaS may be a service provider are UNVERIFIED (from search snippets) 2026-12-23: a private provider also needs a UAE trade licence and a signed Service Provider Agreement (the onboarding phase pages). Approval time not stated. | Product and process. Spec 01 puts UAE PASS in R4 through Keycloak brokering. A government client may want UAE PASS sign-in earlier. Start onboarding early because approval is a gate we do not control | Spec 01 §3 and §11 (integration table), ROADMAP (R4 item), ADR-0011 |

### 3.4 Cross-cutting

| ID | Requirement | Scope | Source and access date | Status | Impact | Document that must change |
| --- | --- | --- | --- | --- | --- | --- |
| GOV-18 | The National Digital Accessibility Policy asks WCAG 2.1 Level AA of public service sites. It is a duty for federal entities and their service providers, and best effort for local government and private entities | Federal and Dubai | <https://assets.u.ae/api/public/content/84ec9317f73249c8a2594d76705d3c46?v=8a2f9df6> (2026-12-23) | VERIFIED. Counsel to confirm whether our product is in scope. Our WCAG 2.2 AA target covers the level | Process. Our Standard is WCAG 2.2 Level AA, which is above 2.1 AA. Add an accessibility conformance report to the supplier pack. Move axe and Playwright checks into CI once staging exists | `docs/ENGINEERING_STANDARDS.md` §10 (no change), supplier pack |
| GOV-19 | Arabic language: government clients may require Arabic UI, Arabic official outputs and possibly Arabic contract documents | All | No official source found. A commercial guide says Arabic is needed for government dealings. Federal procurement documents are published in Arabic | UNVERIFIED. No primary legal text read. The Arabic text of laws prevails over English translations (VERIFIED in the Dubai laws above) 2026-12-23: Federal Decree-Law No. 11 of 2023, Art. 39(1) makes Arabic the default for federal procurement contracts and tender documents; Art. 4(1)(d) leaves construction projects and contracts out of that law. | Product. Spec 01 already requires English and Arabic for R1 UI and official outputs (R-32). Check e-mail, push, PDF export, error messages and the government progress report (L-025) are covered. Arabic search and OCR already in spec | Spec 01 R-32 scope note, spec 03 |
| GOV-20 | Certifications commonly asked in tenders: ISO/IEC 27001, 27017 (cloud), 27018 (personal data in cloud), SOC 2 Type II. DESC's page acknowledges existing certificates instead of repeating audits (GOV-01) | All | No official source makes these mandatory for a SaaS supplier. DESC acknowledgement: <https://www.desc.gov.ae/regulations/certifications/> (2026-12-07) | Common practice. UNVERIFIED as a mandate | Process. ISO 27001 first, because DESC credits it. Budget and calendar are a leader and owner decision. Not needed to start a pilot with a non-government client | ROADMAP (new Phase 6 or 7 item), `docs/security/README.md` |
| GOV-21 | Data residency: the clients' tender or contract is the likely source. No official UAE-wide rule for private SaaS was found. Law No. 24 of 2023 has no location rule. The National Cloud Security Policy page asks for location transparency, not a UAE-only rule | All | See GOV-05, GOV-08, GOV-12 | UNVERIFIED as a statutory rule. Treat as a contractual expectation 2026-12-23: no UAE-wide or Abu Dhabi-wide residency rule for government data was found in the texts read. One sector rule exists for health information in Abu Dhabi (healthcare standard CM 4.2, 2019 edition). | Hosting and architecture. Baseline for a government pilot: storage, backups, logs, metrics, e-mail, support access and processing all in the UAE. Where ADR-0009 allows one region for the pilot, a loss of that region cannot be recovered in-country. This is owner question 3b | ADR-0012, ADR-0009 (owner question 3b), ADR-0005 |
| GOV-22 | Penetration testing and audit rights: a government client may ask for the right to audit us or to run its own penetration test, and for our latest test report or summary | All | No official source found | Common practice. UNVERIFIED | Process and contract. Spec 01 §7 already plans an annual third-party test. Add a customer audit-and-test procedure and a shareable executive summary | Spec 01 §7, threat model §5.3, supplier pack |
| GOV-23 | Incident reporting: the DESC site links an incident-reporting hub (ecrimehub.gov.ae) for Dubai. Client-side deadlines for supplier notification (hours) are not confirmed | Dubai and All | <https://www.desc.gov.ae/regulations/standards-policies/> (link seen, 2026-12-07) | VERIFIED that the link exists. UNVERIFIED for any duty or deadline | Process. Write an incident runbook with a tenant-notification step and a contact path. Pick the target hours when a contract names them | `docs/security/` (new runbook), threat model D-14 |
| GOV-24 | Personnel and support: a news item says ISR v3.0 requires a UAE national to head the information security function. Clients may ask about staff screening and UAE-based support | Dubai | News coverage only (not cited as evidence) | UNVERIFIED. Confirm in the ISR text | Process. Ask for the ISR clause before any hiring decision. Not a product change | Supplier pack |
| GOV-25 | Common government asks of a SaaS: single sign-on with the client's identity provider, MFA, audit-log export to the client's SIEM, vulnerability-fix timelines, data return and deletion on exit, and escrow or continuity terms | All | No official source found | Common practice. UNVERIFIED | Product and process. Keycloak federation (SAML and OIDC), audit export (`audit_log:export` exists), an exit export for all tenant data, and a deletion certificate | Spec 01 §3 and §8, ADR-0005, ADR-0011 |

## 4. Gap list against the current design

What is missing or unclear in our specs, ADRs and threat model for each requirement. "Present" means a document already covers it. The leader decides what to change.

| ID | What is missing or unclear |
| --- | --- |
| GOV-01 | ADR-0009 names DESC only as a host property. Nothing says whether we need our own DESC or ISO certificate, or who asks the client. The hosting matrix lists the AWS certificate validity as UNVERIFIED. No procurement checklist exists |
| GOV-02 | The threat model maps ASVS 5.0.0 only. No ISR control map, and no copy of the ISR text is held |
| GOV-03 | No "intended purpose only" or no-secondary-use statement. ADR-0008 covers AI boundary but not analytics or training on tenant data. No clause library for government contracts |
| GOV-04 | Spec 01 has data classes S1 to S4 (party-internal to wage and financial personal). They describe who inside a project may see a field. They are not a tenant-level government classification. There is no field that records a client's Open, Confidential, Sensitive or Secret rating, and no rule for refusing "Secret" data |
| GOV-05 | No document records Dubai Law No. 24 of 2023 or the DDSE. Spec 01 §7's regulatory table has no Dubai data-law row at all |
| GOV-06 | No requirement from Digital Dubai is recorded. ADR-0012 cannot yet take it into account |
| GOV-07 | No supplier security pack, no annual self-assessment, no whitepaper |
| GOV-08 | ADR-0005 states UAE residency in general. It does not list logs, metrics, e-mail (SES), backups, support access and AI calls as separate in-country items. ADR-0009 has one region for the pilot |
| GOV-09 | No supplier-registration checklist or timeline in the ROADMAP |
| GOV-10, GOV-11 | No Abu Dhabi rule is recorded anywhere (ADR-0009 lists it as UNVERIFIED). The "Restricted" hosting rule, if real, is not reflected |
| GOV-12 | No per-tenant data-location statement and no sub-processor register. No design for sovereign or tiered tenants |
| GOV-13 | No supplier-assessment evidence pack. Supply-chain controls exist (T-rows, CI security jobs in progress) but are not packaged for a client |
| GOV-14 | No IA Standard map. The threat model does not mention it |
| GOV-15, GOV-16 | PDPL is cited in spec 01 §7 as a design basis, with articles UNVERIFIED. Threat model D-14 covers erasure versus audit log. Nothing covers a processor role under a government controller or a government exemption |
| GOV-17 | UAE PASS is R4 only. No early-sign-in option and no onboarding lead-time plan. ADR-0011 (browser session model) does not mention an external national identity provider |
| GOV-18 | Standard §10 requires WCAG 2.2 AA (present). There is no accessibility conformance report, and axe and Playwright checks run locally only (handover risk) |
| GOV-19 | Arabic is required for R1 UI and official outputs (present, R-32). E-mail, push text, PDF exports and Arabic contract or support documents are not stated |
| GOV-20 | No certification plan or budget. Neither ISO/IEC 27001 nor SOC 2 appears in any document |
| GOV-21 | See GOV-08. Owner question 3b is open |
| GOV-22 | Annual third-party test is planned (present). No customer audit-right procedure, no shareable report format, no rules for client-run tests |
| GOV-23 | No incident runbook and no tenant-notification step. Threat model D-14 does not set a notification timeline |
| GOV-24 | No staffing or screening policy |
| GOV-25 | Keycloak federation, audit export and MFA exist or are planned. No exit-export spec for all tenant data, no deletion certificate and no continuity terms |

## 5. Proposed impacts, ranked

Ranking weighs how early the impact blocks a government deal and how costly it is to add late. These are proposals. The leader decides.

1. **Settle residency and DR for a government pilot (GOV-08, GOV-21).** Every government tender found so far leans UAE-only. A single AWS region means no in-country recovery. This is owner question 3b and an ADR-0012 input.
2. **Decide the DESC position (GOV-01).** Host on a DESC-certified provider, and ask whether the client needs our own certificate. This decides the hosting shortlist and the calendar.
3. **Get the primary texts (GOV-02, GOV-06, GOV-11).** The ISR, the full Digital Dubai cloud policy and the Abu Dhabi hosting rules are unread. The IA Regulation v1.1 is read (GOV-14): map its third-party controls (T6). Nothing else in the design is safe to harden until they are.
4. **Tenant data-classification label and "Secret" refusal (GOV-04, GOV-11).** A schema and policy change that is cheap now and expensive after tenants exist.
5. **No secondary use of tenant data (GOV-03).** A one-line ADR-0008 and ADR-0005 statement that blocks analytics and training on tenant content.
6. **Supplier security pack (GOV-07, GOV-13, GOV-22, GOV-23).** Whitepaper, sub-processor register, annual self-assessment, pen-test summary, incident runbook. Mostly writing, but a tender gate.
7. **PDPL stays on for government tenants (GOV-15, GOV-16).** Do not design around an exemption counsel has not confirmed.
8. **Early UAE PASS and client SSO (GOV-17, GOV-25).** Move from R4 to a planned onboarding with lead time, and confirm federation for client identity providers.
9. **Certification plan (GOV-20).** ISO/IEC 27001 first. Budget and date are an owner decision.
10. **Accessibility and Arabic evidence (GOV-18, GOV-19).** We already exceed the likely bar. Produce an accessibility conformance report and check that e-mail, push and PDF output are bilingual.

## 6. For the owner's local session to verify

Done on 2026-12-23 by a cloud session: see the [verification 2026-12-23](../research/local-verification-2026-12.md) for the status of each item. Items it marks `blocked` or `not found` are still open.

Use a real browser. For each item, record the exact text and the URL, then say whether a private SaaS vendor is bound.

| # | URL (blocked or not read) | Fact to confirm | Rows |
| --- | --- | --- | --- |
| 1 | <https://www.desc.gov.ae/regulations/standards-policies/> (request the ISR through the Email Request button, or find a public PDF) | Current ISR version number. Clauses for third parties and suppliers. Incident-reporting duties and deadlines. Any rule on UAE-national staff. Any audit or pen-test right. Any rule on data location | GOV-02, GOV-08, GOV-22, GOV-23, GOV-24 |
| 2 | <https://www.desc.gov.ae/regulations/certifications/> | Does the CSP Security Standard apply to a SaaS vendor on a certified host, or only to the host? Tiers and fees. Current certified-provider list | GOV-01 |
| 3 | AWS `me-central-1` DESC certificate on the DESC list or the AWS Artifact portal | Certificate validity dates and scope (carried from the hosting matrix) | GOV-01 |
| 4 | Digital Dubai policies at <https://www.digitaldubai.ae/knowledge-hub/references> | Government cloud policy and ICT policies under Executive Council Resolution No. 15 of 2022. Any rule that government workloads must use the Dubai Digital Cloud. Dubai information security and data policies for suppliers. The accessibility standard | GOV-06, GOV-18 |
| 5 | <https://dlp.dubai.gov.ae> Law No. 23 of 2023 (Digital Dubai Government Establishment) | Powers over private suppliers | GOV-06 |
| 6 | <https://uaelegislation.gov.ae/en/policy/details/national-cloud-security-policy> (returned 403) and the V2.0 PDF linked on the u.ae page | Sovereignty tiers. Which tier applies to which data class. Whether a private SaaS is a "cloud service provider". Any UAE-only residency rule. Whether the policy applies to emirate-level government entities | GOV-12, GOV-21 |
| 7 | National Third Party Security Policy v1.0 PDF, linked from <https://u.ae/en/about-the-uae/strategies-initiatives-and-awards/policies/cyber-activities/National-Third-Party-Security-Policy> | Who must apply it. Supplier assessment, audit and incident-notification terms | GOV-13 |
| 8 | UAE Information Assurance Standard (current) on the Cyber Security Council or u.ae. The page <https://u.ae/en/information-and-services/justice-safety-and-the-law/cyber-safety-and-digital-security/uae-information-assurance-regulation> was not read, and the government PDF returned 503 | Current version, issuer, who is bound, and the third-party control family | GOV-14 |
| 9 | <https://uaelegislation.gov.ae/en/legislations/1972/download> (PDPL, returned 403), and the Executive Regulations if issued | Article 2 scope and government exemptions. Articles 22 and 23. Breach-notification wording and deadline. Processor duties. Whether Executive Regulations exist | GOV-15, GOV-16 |
| 10 | Abu Dhabi: <https://www.dge.gov.ae> (the page read had no documents) and the Abu Dhabi government portal | Current Abu Dhabi information security and data management standard names and versions. Cloud policy. The "Restricted data" hosting rule and approval path | GOV-10, GOV-11 |
| 11 | DEWA supplier portal and the supplier acknowledgement form (returned 403) at <https://dewa.gov.ae/en/supplier/main-services/procurement> | Exact supplier information-security clauses. Whether a certificate is required at registration. Data-location rule in standard terms | GOV-07, GOV-08 |
| 12 | RTA vendor pages at <https://www.rta.ae> (policies page redirected) and the Dubai supplier portal | Current prequalification steps, thresholds and any security or ISO requirement | GOV-09 |
| 13 | UAE PASS onboarding pages under <https://docs.uaepass.ae/getting-onboarded-with-uae-pass/onboarding-process-for-uae-pass-service-providers> (each phase page) | Prerequisites for a private entity, typical approval time, whether a SaaS may sign in users on behalf of clients, security assessment content | GOV-17 |
| 14 | National Digital Accessibility Policy PDF linked from the u.ae page, and the Dubai Universal Design Code | WCAG version and level. Whether private SaaS used by government is in scope | GOV-18 |
| 15 | Federal Decree-Law No. 11 of 2023 on federal procurement (MoF) and Dubai procurement rules | Any Arabic-language requirement for bids, documents or digital submissions. Any local-content or in-country-presence rule | GOV-19 |

## 7. Questions for counsel

Do not treat these as answered.

1. Is a SaaS vendor hosted on a DESC-certified provider a "cloud service provider" under the DESC CSP Security Standard? (GOV-01)
2. Is a private SaaS vendor a "person determined by the Competent Entity" under Law No. 26 of 2015? (GOV-03)
3. Does PDPL apply to us as a processor for a government controller, and which exemptions reach "government data"? (GOV-15)
4. Which contract clauses must we accept to serve a government tenant (intended-purpose use, audit rights, data location, liability)? (GOV-03, GOV-22)
5. Is the National Digital Accessibility Policy binding on us as a private company providing a digital service to government? (GOV-18)

## 8. Sources read

All read on 2026-12-07 through a page-summarising fetch tool.

| Source | Result |
| --- | --- |
| <https://dlp.dubai.gov.ae/Legislation%20Reference/2015/Law%20No.%20(26)%20of%202015.html> | Read |
| <https://dlp.dubai.gov.ae/Legislation%20Reference/2017/Resolution%20No.%20(2)%20of%202017.html> | Read |
| <https://dlp.dubai.gov.ae/Legislation%20Reference/2023/Law%20No.%20(24)%20of%202023%20Dubai%20Data.html> | Read |
| <https://www.desc.gov.ae/regulations/standards-policies/> | Read. No versions, no downloads |
| <https://www.desc.gov.ae/regulations/certifications/> | Read |
| <https://u.ae/en/about-the-uae/strategies-initiatives-and-awards/policies/cyber-activities/National-Cloud-Security-Policy> | Read (the `digital-transformation` path for the same page returned 404) |
| <https://u.ae/en/about-the-uae/strategies-initiatives-and-awards/policies/cyber-activities/National-Third-Party-Security-Policy> | Read. PDF not read |
| <https://u.ae/en/about-the-uae/strategies-initiatives-and-awards/policies/government-services-and-digital-transformation/national-digital-accessibility-policy> | Read. PDF not read |
| <https://www.dubai.ae/accessibility> | Read |
| <https://docs.uaepass.ae/getting-onboarded-with-uae-pass/onboarding-process-for-uae-pass-service-providers> | Read. Phase pages not read |
| <https://www.adda.gov.ae/> and <https://www.dge.gov.ae/intro/> | Redirect and title only |
| <https://www.digitaldubai.ae/> | Read. Policy pages not reached |

Blocked or failed: `uaelegislation.gov.ae` (403, twice), the UAE IA Regulation government PDF (503), `csc.gov.ae` (503), the DEWA supplier form (403), the RTA policies page (redirect not followed), the UAE IA page on `u.ae` (not fetched).

Secondary leads used only to decide what to verify, never as evidence: law-firm notes on PDPL and the cloud policy, a consultancy note on the IA Standard, vendor compliance pages, and news items on the ISR and Dubai cloud.
