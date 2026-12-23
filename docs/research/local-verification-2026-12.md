# Verification of blocked official pages and attendance APIs (December 2026)

This page carries out Part A and Part B of
[local-session-brief.md](local-session-brief.md). A cloud session did it, because
most of the official pages now answer. Part C was not done. All pages were
accessed on **2026-12-23** unless a row says otherwise.

## How to read this page

- `confirmed`: the document on main is right.
- `changed`: it is wrong, out of date or incomplete; the last column says what is true now.
- `not found`: the official page or document was read and does not answer.
- `blocked`: the site answered 403, reset the connection, or wants a request form or a login. Nothing was done to get round it.
- Quotes are verbatim from the source. "Translation" marks our own reading of an Arabic text; the Arabic governs and counsel should confirm it.
- Search results only pointed to addresses. No search snippet is used as evidence.

## What matters most

### May a government entity run its own installation at a commercial cloud host in the UAE?

- **Dubai government and semi-government: yes at a certified host, as far as the texts read go.** The DESC CSP Security Standard is "mandatory for all CSPs wishing to offer cloud services for Dubai government and semi government entities". AWS (Middle East, UAE), Azure (UAE North and UAE Central), Alibaba Cloud (Dubai) and Moro Hub each state that they hold it. No text read requires a government host. The full Dubai cloud policy and the ISR are not public, so the client's IT department has to confirm.
- **Abu Dhabi: not stated.** No rule on hosting restricted data was found. The government says it is moving its own entities to a sovereign cloud and a unified government data centre. Ask the client before quoting.
- **Federal: not settled.** The national standard read (UAE IA Regulation v1.1) lets an entity use cloud services and asks it to set the requirements itself. The National Cloud Security Policy v2.0 document, which may tie the kind of cloud to the data class, could not be read.
- The design needs, for every government client: a host chosen per client, and the client's written data classification before the host is chosen.

### May a government entity's documents reach a model hosted outside the UAE?

No document read answers this for construction documents. Three things bear on it:

- PDPL does not apply to government data or to government authorities that hold personal data (Art. 2(2)), so it neither allows nor forbids this for them.
- The UAE IA Regulation tells a government entity to check for rules "preventing certain types of information from being stored outside national borders". Contracts and classification decide.
- One sector standard does forbid it for health information: the Abu Dhabi healthcare information and cyber security standard, control CM 4.2 (<https://www.doh.gov.ae/-/media/Feature/Aamen/Abu-Dhabi-healthcare-information-and-cyber-security-standard-ADHICS.ashx>, read 2026-12-23: the February 2019 edition, version 0.9). A healthcare entity is not to use cloud services for information that contains health information, and is to keep health information from leaving the UAE. The later V2 edition was not read, and the standard does not cover construction documents as such.

The design needs: AI calls off by default for government installations, switched on only with the client's written agreement, and able to use a model hosted in the UAE.

### Other changes the design or the plan should take up

- The UAE IA Regulation binds all UAE government entities, and its third-party controls (T6) ask for agreements, monitoring, audit where possible and an exit plan. The design needs an answer to each.
- Dubai's ISR applies to "consultants, contractors and visitors" who are engaged with a government entity. A supplier that handles government information is in its reach.
- RTA prequalification asks for a trade licence at least 3 years old and 3 years of experience in the same scope. The plan for an RTA pilot needs a route (for example through a qualified partner).
- UAE PASS asks a private service provider for a UAE trade licence and a signed Service Provider Agreement.
- Federal procurement law excludes construction projects and contracts.

Counts for Part A (25 items): 5 `confirmed`, 10 `changed`, 3 `not found`, 7 `blocked`.

## Part A.1: government compliance

| # | Item | URL read | Accessed | Document and version | Verbatim evidence | Status | What changes in our doc |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | DESC ISR text | <https://www.desc.gov.ae/regulations/standards-policies/> | 2026-12-23 | Web page. The ISR itself is behind an "Email Request" link; no version on this page | "applicable to all Dubai Government Entities, including but not limited to employees, consultants, contractors and visitors who are not government employees but are engaged with it through various means" | `blocked` (the text) | GOV-02: the scope reaches contractors and consultants engaged with an entity. Supplier clauses, deadlines, staffing, audit and location rules remain unread (GOV-08, GOV-22 to GOV-24) |
| 2 | CSP Security Standard | <https://www.desc.gov.ae/regulations/certifications/> and <https://www.desc.gov.ae/regulations/certified-providers/> | 2026-12-23 | Web pages. Based on ISO/IEC 27001, 27002, 27017, "ISR:2017 v.02" and CSA CCM 3.0.1 | "Compliance with this standard is mandatory for all CSPs wishing to offer cloud services for Dubai government and semi government entities." It "sets out requirements and guidance for CSPs and those organizations using any cloud services" | `confirmed` | GOV-01 stands. SaaS is not named. Tiers and fees: not stated. The list headed "Cloud Service Provider" on the providers page holds 25 firms, many with expiry dates already past, and names none of AWS, Microsoft or Alibaba. Do not use that list to rule a host in or out |
| 3 | AWS `me-central-1` DESC certificate | <https://aws.amazon.com/compliance/desc_csp_security_standard/> | 2026-12-23 | AWS compliance page | "licensed by Dubai Electronic Security Centre (DESC)"; "The DESC certification covers the AWS Middle East (UAE) Region."; yearly audit, "recertification every 3 years" | `blocked` (validity dates need AWS Artifact, a login) | Region scope confirmed. Validity dates stay unknown. Azure states the same for UAE North and UAE Central (<https://learn.microsoft.com/en-us/azure/compliance/offerings/offering-uae-desc>) |
| 4 | Digital Dubai policies | <https://www.digitaldubai.ae/knowledge-hub/references> and the PDFs it links | 2026-12-23 | Executive Council Resolution No. 15 of 2022 (Arabic, Official Gazette 563, 29 March 2022); "ICT Cloud Policy" (a one-page summary) | Resolution, Art. 7: "على الجهات الحكومية الالتزام بما يلي" (translation: government entities must apply the policies on the set phases). Art. 3 lists government data centres and government cloud computing among the policy areas. Summary: "a strategic direction for Dubai Government entities to utilize cloud services where feasible and viable" | `changed` | GOV-06 is now verified: the Authority's policies bind government entities, with exemptions possible (Art. 8). No duty on a supplier and no duty to use a government cloud appears in either text. The full cloud policy is not published. The accessibility standard was not found |
| 5 | Law No. 23 of 2023 | <https://dlp.dubai.gov.ae> | 2026-12-23 | Not read | Connection reset on every try, with curl and with a browser | `blocked` | None |
| 6 | National Cloud Security Policy | <https://u.ae/en/about-the-uae/strategies-initiatives-and-awards/policies/cyber-activities/National-Cloud-Security-Policy>; the V2.0 PDF on `csc.gov.ae`; <https://uaelegislation.gov.ae/en/policy/details/national-cloud-security-policy> | 2026-12-23 | u.ae summary page read. PDF not read (connection reset). Legislation portal 403 | "Requirements to ensure that cloud consumers are aware about the location at which data is stored, processed, and managed from." Also "on-site technical support for Sovereign Cloud environments" | `blocked` (the policy text) | GOV-12: a Sovereign Cloud kind exists in the policy. Its tiers, which data needs it, and whether it binds emirate entities remain unread. This is the most important document still missing |
| 7 | National Third Party Security Policy | <https://u.ae/en/about-the-uae/strategies-initiatives-and-awards/policies/cyber-activities/National-Third-Party-Security-Policy> | 2026-12-23 | u.ae summary page. The v1.0 PDF on `csc.gov.ae` reset the connection | "It defines governance, risk management, supplier assessment, supply chain security, contracts, monitoring, and resilience measures." | `blocked` (the policy text) | None. GOV-13 stays at the topic list |
| 8 | UAE Information Assurance Regulation | <https://tdra.gov.ae/-/media/About/regulations-and-ruling/EN/UAE-Information-Assurance-Regulation-v1-1-pdf.ashx> | 2026-12-23 | UAE IA Regulation, Version 1.1, March 2020, TRA | "All UAE government entities and other entities identified as critical by TRA are obligated to implement these". T6.3.2: cloud agreements must cover "where information with applicable restrictions will be stored or transmitted" and "information migration plans at the end of the service period" | `changed` | GOV-14: the text on the official site is v1.1 (2020), issuer TRA (now TDRA). No official page showing a v2.1 was found; the council's site was unreachable, so a newer version is not ruled out. It binds government entities, so "a federal client may not be bound" is wrong. Third-party family: T6 (T6.1 to T6.3) and M1.3.7 |
| 9 | PDPL | <https://assets.u.ae/api/public/content/954629a06cc64fd887771ce3273d6154?v=21d88839>, linked from <https://u.ae/en/about-the-uae/digital-uae/data/data-protection-laws> | 2026-12-23 | Federal Decree-Law No. 45 of 2021, Arabic, a Dubai Judicial Institute print. Issued 20 September 2021, in force 2 January 2022. `uaelegislation.gov.ae` answered 403 | Art. 2(2): "لا تسري أحكام هذا المرسوم بقانون على ما يأتي: أ. البيانات الحكومية. ب. الجهات الحكومية المتحكمة بالبيانات الشخصية أو تلك التي تقوم بمعالجتها" (translation: it does not apply to government data, or to government authorities that control or process personal data) | `changed` | GOV-15: the exemption is in the law itself. GOV-16: Art. 22 allows transfer abroad to countries with adequate protection as approved by the Data Office; Art. 23 lists the exceptions (contract, express consent, legal claims and others). Art. 9: the controller reports a breach to the Office, and tells the person, within periods left to the Executive Regulations; a processor tells the controller as soon as it knows. Art. 8 lists processor duties, including a record of processing and erasure or return at the end. Executive Regulations: none found. Keep PDPL controls on for every client |
| 10 | Abu Dhabi standards | <https://data.abudhabi/opendata/sites/default/files/AD-Gov-Data-Management-Policy-EN-v1.0.pdf>; <https://www.dge.gov.ae/en/news/2025-dge-highlights> | 2026-12-23 | Abu Dhabi Government Data Management Policy, v1.0, ADSIC-DM-PD03 (issued by the former ADSIC; whether it is still current is not stated) | "Compliance with the Data Management Policy is mandatory." "The Entity must also ensure that any suppliers or sub-contractors they engage abide by their obligations". DGE: "full sovereign cloud migration" | `not found` (the restricted-data rule and the current security standard) | GOV-11: suppliers are bound through the entity under this policy, which relies on the "approved Information Security Standards in Abu Dhabi Government" without setting them out. The "Restricted data on government infrastructure" rule was found nowhere official. GOV-10 stands |
| 11 | DEWA supplier terms | <https://dewa.gov.ae/en/supplier/main-services/procurement>, <https://www.dewa.gov.ae> | 2026-12-23 | Not read | HTTP 403 | `blocked` | None |
| 12 | RTA prequalification | <https://www.rta.ae/wps/portal/rta/ae/home/about-rta/contractors-suppliers> ("General Policies"); <https://www.rta.ae/links/bids/EPQ-Guideline-Prequalification-Vendor-Inside-UAE.pdf> | 2026-12-23 | Web page; the guide is marked "RTA 2016" | Pre-qualification for contracts "exceeding AED one million per contract", and RTA may require it below that. "The Trade licence must be at least 3 years old." and "at least 3 years of experience in the same scope of work" | `changed` | GOV-09: add the licence age and experience conditions, and a UAE branch for a foreign firm. No information-security or ISO requirement is stated on the page. The Dubai government supplier portal was not read |
| 13 | UAE PASS onboarding | <https://docs.uaepass.ae/getting-onboarded-with-uae-pass/onboarding-process-for-uae-pass-service-providers> and its four phase pages | 2026-12-23 | UAE PASS documentation | "request for valid UAE Trade license for private entities"; "SPA/MOU signing process (For private entities-Service Provider Agreement"; assessment needs "video recordings of all the scenarios" | `confirmed` | GOV-17 stands; add the trade licence and agreement for private providers. Approval time: not stated. Signing in users for client organisations: not stated |
| 14 | National Digital Accessibility Policy | <https://assets.u.ae/api/public/content/84ec9317f73249c8a2594d76705d3c46?v=8a2f9df6>; <https://www.dubai.ae> | 2026-12-23 | National Policy for Digital Accessibility (PDF). Dubai Universal Design Code not read (403) | "All public service sites must comply with Level AA of the WCAG 2.1." It applies to "All partners, contractors and outsourced staff personnel" in transactions with a government entity; local government and private entities "should take this document into account, and exert the best efforts in compliance" | `changed` | GOV-18: the level is WCAG 2.1 AA. It is a duty for federal entities and their service providers, and best effort for local and private ones. Our 2.2 AA target covers it |
| 15 | Procurement law and Arabic | <https://mof.gov.ae/wp-content/uploads/2024/01/Federal-Law-No.-11-of-2023-on-Procurements-in-the-Federal-Government.pdf> | 2026-12-23 | Federal Decree-Law No. 11 of 2023, Ministry of Finance English text | Art. 39(1): "Contracts, Tender Documents, appendices, and correspondence related thereto shall be drafted in the Arabic language, and English language may be alternatively used if the Federal Entity deems it necessary." Art. 4(1)(d) excludes "Construction projects and contracts" | `changed` | GOV-19: for federal non-construction procurement, Arabic is the default. Encouraging national products and local suppliers is listed among the duties of the procurement function (item 8). Dubai Law No. 12 of 2020 is on `dlp.dubai.gov.ae`, which was unreachable (`blocked`) |

## Part A.2: hosting providers

| # | Item | URL read | Accessed | Document and version | Verbatim evidence | Status | What changes in our doc |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Core42 | <https://www.core42.ai/products/sovereign-enabled-public-cloud>, <https://www.core42.ai/products/sovereign-private-cloud> | 2026-12-23 | Product pages | "combines Azure services in the UAE with Core42 sovereign controls"; "For Public / Open and Confidential / Sensitive data."; private cloud "Designed for Secret and Top Secret workloads", "Tier III data centers in the UAE" | `changed` | Matrix §1: now verified from the vendor. Two offers, split by data class. Certifications and prices: not stated |
| 2 | e& enterprise | <https://www.eand.ae/en/enterprise-and-government/index.html> | 2026-12-23 | Web page | "UAE-based sovereign AI options"; "Regional Data Centres" | `not found` | No cloud service catalogue or certification was found. Stays UNVERIFIED |
| 3 | du | <https://www.du.ae/tech/nationalhypercloud-huawei>, <https://www.du.ae/tech/nationalhypercloud-oracle> | 2026-12-23 | Product pages | "National Hypercloud is a sovereign cloud platform built on Huawei’s full-stack cloud architecture"; "Fully hosted within the UAE". On Oracle: "All customer data is stored locally within our in-country data centers." | `changed` | du sells two UAE-hosted clouds, on Oracle and on Huawei. DESC or other certification: not stated on these pages |
| 4 | Moro Hub | <https://www.morohub.com/en/services/cloud-services/>, <https://www.morohub.com/en/green-data-center> | 2026-12-23 | Web pages | "with Moro Hub’s DESC-certified cloud, we assure you that 100% of your corporate data stays in the UAE"; "powered by VMware"; "ISO 9001, ISO 20000, ISO 22301, and ISO 27001 certifications" | `changed` | A DESC-certified cloud by its own statement. Certificate scope and dates: not stated |
| 5 | Khazna | <https://khaznadatacenters.com/> | 2026-12-23 | Web page | "30 live data centers"; "certifications for ISO 27001, LEED Gold, Estidama Pearl-4 and Uptime Institute's Tier III" | `confirmed` | A data-centre operator; no managed cloud offered on the pages read |
| 6 | Google Cloud | <https://docs.cloud.google.com/compute/docs/regions-zones>, <https://cloud.google.com/about/locations> | 2026-12-23 | Documentation | Middle East zones listed: `me-central1` "Doha, Qatar", `me-central2` "Dammam, Saudi Arabia", `me-west1` (Tel Aviv) | `confirmed` | No UAE region listed. No announced one seen |
| 7 | DESC standard and ISR text | <https://www.desc.gov.ae/> | 2026-12-23 | Not read | Both sit behind "Email Request" links | `blocked` | See rows A.1 1 and 2 |
| 8 | Oracle UAE regions | <https://docs.oracle.com/en-us/iaas/Content/General/Concepts/regions.htm>, <https://docs.oracle.com/en-us/iaas/Content/postgresql/overview.htm> | 2026-12-23 | Documentation | "UAE Central (Abu Dhabi) me-abudhabi-1" and "UAE East (Dubai) me-dubai-1", one availability domain each | `confirmed` | Regions confirmed. Whether OCI Database with PostgreSQL is offered in them: not stated on the pages read. The `oracle.com` regions page no longer resolves to a page (404) |
| 9 | Alibaba Cloud DESC | <https://www.alibabacloud.com/en/trust-center/desc> | 2026-12-23 | Trust Center page | "has obtained the DESC CSP Security Standard certification covering the data centers deployed in the Dubai Region" | `changed` | The scope is now known: the Dubai Region. Validity dates: not stated |
| 10 | Abu Dhabi and federal residency | See rows A.1 6, 8 and 10 | 2026-12-23 | As there | As there | `not found` | No UAE-wide or Abu Dhabi-wide residency rule for government data was found in the texts read |

## Part B: attendance systems

Our generic push route takes only a batch signed with the HMAC tier of
[06-site-attendance.md](../design/06-site-attendance.md). No vendor document read
describes such a signature, so no system can push to it as it is. Scores:
`push fits` (vendor events need only a mapping), `needs a gateway` (a small
service or job receives or pulls, maps and signs), `export only`, `unknown`.

| Vendor | UAE presence found | Fit |
| --- | --- | --- |
| ZKTeco (BioTime) | Yes, a Dubai office (<https://www.zkteco.me/contact-us>) | `needs a gateway` |
| Suprema (BioStar 2 / X) | Yes, Suprema Middle East FZCO (<https://supremainc.com/en/about/global-office.asp>) | `needs a gateway` |
| Hikvision | Not verified (contact page answered 403) | `unknown` |
| HID | Not verified (site answered 403) | `unknown` |
| Anviz (CrossChex Cloud) | Not found on the pages read; keep only if a client already has it | `needs a gateway` |
| IDEMIA (MorphoManager) | Yes, Dubai offices (<https://www.idemia.com/locations>) | `export only` |
| innDex (construction workforce platform) | A UAE project is described (<https://www.inndex.co.uk/case-studies/isg-middle-east-site-compliance>) | `unknown` |

### ZKTeco BioTime and BioTime Cloud

| Field | Finding |
| --- | --- |
| API | REST pull. Cloud manual v1.0 (August 2023, <http://zkteco.me/download-file/3298>) has a transaction list `/iclock/api/transactions/`. BioTime 9.5 API manual (<https://www.zkteco.me/download-file/3525>) shows report endpoints such as `/att/api/firstInLastOutReport/`. Database "middle tables" sync people, not punches (<https://www.zkteco.me/download-file/3401>). No webhook in either API manual. Devices use an "Attendance PUSH Protocol" towards BioTime; its specification was not found |
| Documentation | Public downloads |
| Authentication | Token from a user name and password (and company name in the cloud): JWT or general token |
| Event fields | Person `emp_code`, device `terminal_sn`, `punch_time`, `punch_state`, `verify_type`, `upload_time`. Some samples give `punch_time` with no time zone. Meaning of the `punch_state` and `verify_type` codes: not stated on the pages used |
| Matching and templates | The product page lists "Auto-Sync of Biometric Templates", so the server holds templates too |
| Cloud and location | BioTime Cloud exists (`*.biotimecloud.com`). Hosting country: not stated |
| Fit | `needs a gateway` (pull, then sign and push). The 9.5 transaction endpoint must be tried against a real server |

### Suprema BioStar 2 and BioStar X

| Field | Finding |
| --- | --- |
| API | REST pull, `POST /events/search`; live events over a WebSocket (<https://support.supremainc.com/en/support/solutions/articles/24000022040>, <https://support.supremainc.com/en/support/solutions/articles/24000072557>). Device SDK exists. No webhook described |
| Documentation | Public (<https://bs2api.biostar2.com/>) |
| Authentication | `POST /api/login`, then the `bs-session-id` header |
| Event fields | `id`, `index`, `device_id`, `user_id`, `datetime` (ISO-8601, `Z`), `server_datetime`, `timezone` of the device, `event_type_id` code, `door_id`. In and out direction: not shown in the sample read. Method: carried by the event type code |
| Matching and templates | "designed to authenticate users by matching the templates stored inside the device"; templates can instead live on a smart card (<https://support.supremainc.com/en/support/solutions/articles/24000088802>) |
| Cloud and location | The "cloud" feature is a tunnel: "No BioStar 2 server data is hosted in our cloud server." (article of 2020, <https://support.supremainc.com/en/support/solutions/articles/24000019806>) |
| Fit | `needs a gateway`, on the client's network beside the server |

### Hikvision

| Field | Finding |
| --- | --- |
| API | Not read. `tpp.hikvision.com` and `www.hikvision.com` answered 403 |
| Documentation, authentication, event fields, templates, cloud | Unknown |
| Fit | `unknown`. Ask the vendor or the client's installer for the ISAPI access-control guide and the HikCentral OpenAPI guide |

### HID

| Field | Finding |
| --- | --- |
| API | A developer portal exists (<https://developers.hidglobal.com/>): "a library of SDKs, APIs and tools". The Origo API addresses now land on that portal page, and `hidglobal.com` answered 403 |
| Documentation, authentication, event fields, templates, cloud | Unknown |
| Fit | `unknown` |

### Anviz CrossChex Cloud

| Field | Finding |
| --- | --- |
| API | Webhooks push records; a REST call pulls them (<https://community.anviz.com/t/how-to-synchronize-the-time-attendance-data-to-the-third-party-systems/491>, <https://community.anviz.com/t/how-to-use-api-to-get-the-records-from-the-crosschex-cloud/726>) |
| Documentation | Posts on the vendor's forum. API access is switched on per account by Anviz |
| Authentication | Pull: `api_key` and `api_secret` give a token. Webhook: a fixed password sent in the header `HTTP_AUTHORIZE_SIGN` (the header name was not found again in the text of the cited pages), not a signature over the body |
| Event fields | `check_time` (UTC), `check_type`, employee `workno`, device `serial_number`. Verification method: not stated |
| Matching and templates | The cloud manual says the system uploads "employee's information and biometric template to the hardware devices", so the cloud holds templates |
| Cloud and location | "based on Amazon Web Server (AWS)", worldwide (`us.`) and Asia-Pacific (`ap.`) servers (<https://www.anviz.com/crosschex-cloud-manual.html>). No UAE server named |
| Fit | `needs a gateway`. The design needs a PDPL transfer check before a client uses it |

### IDEMIA MorphoManager

| Field | Finding |
| --- | --- |
| API | "Automatic export of transaction history for import into payroll packages"; runs on SQL Server (<https://www.idemia.com/wp-content/uploads/2022/01/morphomanager-idemia-brochure-202306.pdf>). No public event API found. The terminal support portal lists SDK release notes |
| Documentation | Brochure public; integration detail appears to sit in the support portal |
| Authentication | Not stated |
| Event fields | Not stated |
| Matching and templates | The product page says MorphoManager enrols fingerprint and face templates and can encode smartcards |
| Cloud and location | No cloud version stated |
| Fit | `export only` (our CSV import) |

### innDex

| Field | Finding |
| --- | --- |
| API | Not stated. The case study describes turnstile attendance and a downloadable report |
| Fit | `unknown`; a client that uses it starts with our CSV import |

### What the attendance design needs

- A gateway or pull job for every vendor. Pull mode is designed (§5.3) but not
  built in R1, so R1 offers the push contract for a gateway, and CSV import.
- A stable per-device sequence made by the adapter. Vendor records carry their own
  ids (BioStar `id` and `index`), not our `device_seq`.
- A time zone per terminal or server, for times that arrive without one.
- A rule for direction when the vendor sends none (for example from the door).
- A table per vendor that maps method codes to `verification_method`.
- A statement to the client that vendor servers may hold biometric templates under
  the client's control, and that our platform never receives them.

## Pointers in the owner's regulation reference

- `FED-SEC-003` (PDPL applied to security data): checked against the law text in row A.1 9.
- `FED-TEL-004` (federal decree-law announced 10 December 2026: the telecom
  regulator may license data centres). Its sources are news and a law blog, not
  opened here. It bears on the choice of host once published.
- `FUJ-DIG-001` (Fujairah Law 4 of 2026). The official news agency confirms that
  the new authority is to regulate data centres and protect data and privacy
  (<https://www.wam.ae/en/article/c3ncxzl-ham%E2%80%8B%E2%80%8Bad-sharqi-issues-law-establishing-fujairah>).
  No implementing rules are known.

## Blocked items

| Item | What stopped it |
| --- | --- |
| DESC ISR and CSP Security Standard texts | Given only on an email request |
| AWS DESC certificate validity | AWS Artifact needs a login |
| `uaelegislation.gov.ae` (Cloud Security Policy, PDPL original) | HTTP 403, and a browser is shown a block page |
| `csc.gov.ae` (Cloud Security Policy v2.0, Third Party Security Policy v1.0) | Connection reset |
| `dlp.dubai.gov.ae` (Law 23 of 2023, Law 12 of 2020) | Connection reset |
| DEWA supplier pages, `dubai.ae` | HTTP 403 |
| Hikvision developer and company sites | HTTP 403 |
| HID company site; Origo API pages | HTTP 403; redirect to a portal landing page |
| ZKTeco `zkteco.com` | HTTP 403 (the Middle East site was read instead) |
| `addata.gov.ae` policies | TLS certificate refused by the client; not bypassed |
