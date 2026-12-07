# Staff and company documents on a UAE construction project: research for L-046

- **Date:** 2026-12-07.
- **Purpose:** inform the demo seed, spec 01 (platform core), spec 04 (quality, HSE), spec 06 (workforce) and the data classification policy, after the owner asked (L-046) that every party's staff documents live in the app, that expiry alerts reach each company, that a "share with PRO" button exists, and that an organisation chart shows every important person.
- **Scope:** research only. Nothing in the repository was changed. No personal data and no real names appear below. All sample values are synthetic.
- **Reading the evidence tags.** Every factual row carries one of these tags:
  - **[V]** read on an official government or regulator page, or an official PDF, during this research.
  - **[VS]** read on a non-official page (law firm, vendor, news) that I fetched.
  - **[SN]** seen only inside a web-search result summary. The page itself was not opened. Treat as a lead.
  - **UNVERIFIED** not confirmed from any page I read. The check to run is given.
- **Fines and fees change often.** Every amount here is a research finding with a date, never a rule to hard-code. The product holds them in rule-pack data (ADR-0006), as spec 06 already says.

## 1. Summary

- A UAE construction employer must track at least nine personal document types per worker: passport, residence visa, Emirates ID, MOHRE work permit (labour card), employment contract, health insurance, medical fitness result, ILOE unemployment insurance, and (for drivers and operators) a driving licence or operator card. Site induction and safety training are project records on top of these.
- Role certificates are driven by three layers: federal (MOHRE Ministerial Resolution 44 of 2022: a health and safety officer for construction employers with 100 or more workers), emirate (Dubai Municipality OHS practitioner certification, Dubai Law No. 7 of 2025 professional competency certificates, Abu Dhabi ADPHC practitioner registration), and market practice (NEBOSH, IOSH, PAL cards, scaffold tickets).
- Dubai now has an official certification scheme for OHS practitioners (DM-HSD-S3, issued 1 November 2025, certificate valid two years) and a DDA circular that requires EIAC-accredited certification for crane operators, supervisors, riggers and signalmen. These are the strongest verified role-certificate rules found.
- The federal personal data law (Federal Decree-Law No. 45 of 2021) is in force, but its executive regulations had not been issued as of the latest check I could find (3 December 2026, single secondary source). Its article text could not be fetched (HTTP 403). Every article-level privacy claim below is therefore UNVERIFIED until counsel or a real browser confirms it.
- Recommendation on classification: keep passports, Emirates IDs, visas and labour cards at **S3**, not S4. Reserve S4 for wage and bank data. Add a handling flag for health documents and a rule that the document is visible to the employing organisation only (table class PRV). Everyone else sees a **compliance status**, not the document.
- The product already plans most of the data model in spec 06 (`worker_document`, `worker_certificate`, `competency_requirement`) but at release R3 and for labourers only. The owner wants the demo and R1 to show documents, alerts, "share with PRO" and an organisation chart. Section 9 lists what to pull forward.

## 2. Reference catalogue of document types (seed data)

### 2.1 How to read the catalogue

- **Code:** proposed stable code for the seed table `document_type`. `P-` is a person document, `C-` is a role certificate or licence held by a person, `O-` is a company document.
- **Typical validity:** what the sources say. Where a source gives none, the cell says "not stated".
- **Renewal lead:** an **app default alert offset (proposed)**, not a legal deadline, unless the cell cites a source. Spec 06 already sets 90, 60 and 30 days as the default alert offsets (BP-8.1.2).
- **Sensitivity:** S-class from `docs/security/data-classification.md` section 1. Proposed changes are marked **(proposed)**.
- **Arabic names:** best-known standard terms. Have a native reader review them before they enter the UI. They are not evidence.
- **Required for:** the roles in section 3. `ALL` means every person on the payroll of a company working on site. Emirati and GCC nationals do not hold residence visas, so `P-RESVISA` and `P-WORKPERMIT` apply to expatriate staff only (the work permit page lists separate permits for UAE and GCC nationals, [VS: u.ae work permits](https://u.ae/en/information-and-services/jobs/sector-of-employment/employment-in-the-private-sector/work-permits)).

### 2.2 Person documents

| Code | Name (EN) | Name (AR) | Applies to | Issuing authority | Typical validity | Renewal lead (app default) | Sensitivity | Required for |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P-PASSPORT | Passport | جواز السفر | Person | Country of nationality | Set by the issuing country (not stated by UAE sources) | 180 days | S3 | ALL (expatriates) |
| P-RESVISA | Residence visa (employment) | تأشيرة الإقامة | Person | ICP, processed through the emirate's GDRFA (per the u.ae Emirates ID and medical fitness pages, which name ICP and the GDRFAs; no visa page could be read) | Commonly two years for employment. UNVERIFIED: u.ae renewal page returned 404 | 90 days | S3 | ALL (expatriates) |
| P-EID | Emirates ID | الهوية الإماراتية | Person | ICP [V](https://u.ae/en/information-and-services/visa-and-emirates-id/emirates-id) | Not stated on the u.ae page. UNVERIFIED (commonly aligned with the visa) | 90 days. The page says renewal is allowed up to six months before expiry | S3 | ALL |
| P-WORKPERMIT | MOHRE work permit and labour card | تصريح العمل / بطاقة العمل | Person | MOHRE | Most permits two years [V](https://u.ae/en/information-and-services/jobs/sector-of-employment/employment-in-the-private-sector/work-permits) | 90 days | S3 | ALL (expatriates, and nationals under their own permit type) |
| P-EMPCONTRACT | Employment contract and job offer | عقد العمل | Person | Employer and MOHRE (Ministerial Decree No. 46 of 2022 sets the forms, per the u.ae page) | Fixed term or unlimited, UNVERIFIED | Term end minus 90 days | S3 for the document. Wage fields inside are S4 | ALL |
| P-HEALTHINS | Mandatory health insurance policy | وثيقة التأمين الصحي | Person | Insurer, regulated by DHA (Dubai) or DOH (Abu Dhabi); nationwide since 1 January 2025 [V](https://u.ae/en/information-and-services/health-and-fitness/Healthcare-access-and-insurance/getting-a-health-insurance) | Policies valid two years [V, same page] | 90 days | S3 with a **health flag (proposed)** | ALL |
| P-MEDFIT | Medical fitness result for residence | شهادة اللياقة الطبية | Person | Dubai Health centres in Dubai, Emirates Health Services in the northern emirates [V](https://www.dubai.ae/living/healthcare/medical-fitness-for-residence-visa) | Not stated. Tied to the visa application | 90 days (shown with the visa) | S3 with a **health flag (proposed)** | ALL (applicants aged 18 and over) |
| P-ILOE | Unemployment (ILOE) insurance subscription | التأمين ضد التعطل عن العمل | Person | MOHRE scheme, insurer pool [V](https://www.dubai.ae/living/jobs-employment/involuntary-loss-of-employment) | Annual or multi-year plan, UNVERIFIED | 60 days | S3 | ALL employees in scope. Not investors, domestic workers, temporary contracts or juveniles |
| P-DRVLIC | UAE driving licence | رخصة القيادة | Person | Emirate traffic authority (RTA in Dubai) | Five years for residents [SN](https://u.ae/en/information-and-services/transportation/driving-and-licensing/get-a-driving-licence) | 60 days | S3 | Driver, Operator (road-going plant) |
| P-INDUCTION | Site induction record | سجل التوعية بالموقع | Person per project | Main contractor HSE | Per project, no statutory term found | Per project policy | S1 | ALL on site |
| P-SAFETYTRAIN | Safety training record (generic) | سجل التدريب على السلامة | Person | Employer or accredited trainer | Per course | Per course | S1 | ALL (role-dependent) |
| P-DEGREE | Attested degree and experience certificates | الشهادات الجامعية المصدقة | Person | University, attested chain. UNVERIFIED: attestation steps not researched | Does not expire | None | S3 | Engineers, QS, planner, surveyor |

### 2.3 Role certificates and licences held by a person

| Code | Name (EN) | Applies to | Authority or accreditation | Typical validity | Renewal lead (app default) | Sensitivity | Required for |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C-SOE | Society of Engineers UAE membership | Engineers | Society of Engineers. A Dubai Municipality guideline says all engineers must be members [SN](https://www.dm.gov.ae/dubai-municipality-and-society-of-engineers-sign-mou/) | Annual, UNVERIFIED | 60 days | S1 | PM, project, site and MEP engineers, QA/QC engineer |
| C-DM-ENG | Dubai Municipality engineer accreditation and Engineering Activities Permit | Engineers working in Dubai | Dubai Municipality, Dubai Engineering Qualification System, launched February 2022 [V](https://www.dm.gov.ae/?p=100084) | Not stated | 90 days | S1 | Same as C-SOE, Dubai projects |
| C-ADM-ENG | Abu Dhabi engineer and contractor classification | Engineers and firms in Abu Dhabi | Department of Municipalities and Transport (DMT) [SN](https://enterpriseam.com/uae/2025/11/24/abu-dhabi-updates-contractor-classification-rules/) | UNVERIFIED | 90 days | S1 | Same, Abu Dhabi projects |
| C-DM-PCC | Professional Competency Certificate for contractor technical staff | Engineers and technicians of contractors in Dubai | Dubai Municipality under Dubai Law No. 7 of 2025, in force 8 January 2026 [SN](https://www.dlapiper.com/en/insights/publications/2025/07/dubai-tightens-the-bolts) | UNVERIFIED | 90 days | S1 | Contractor engineers and technicians, Dubai. Exact grades UNVERIFIED |
| C-OHS-DM | Certified OHS Practitioner (Dubai) | HSE staff | Dubai Municipality Health and Safety Department, scheme DM-HSD-S3 V1.0, issued 1 November 2025, via EIAC-accredited certification bodies [V](https://dmpmedia.dm.gov.ae/uploads/2025/12/DM-HSD-S3_Certification-Scheme-for-OHS-Practitioner_V1.pdf) | Two years from issue. Renewal before the end of year two [V, same PDF, clauses 8.4 and 8.6] | 120 days (renewal needs two years of evidence) | S1 | HSE manager, HSE officer, Dubai |
| C-OSHAD | OSH practitioner registration (Abu Dhabi): general practitioner, senior practitioner, auditor | HSE staff | Abu Dhabi Public Health Centre (ADPHC), Qudorat programme, registration on TAMM, announced 8 April 2026 [V](https://www.mediaoffice.abudhabi/en/health/abu-dhabi-public-health-centre-launches-competency-based-regulatory-framework-for-registration-of-occupational-health-and-safety-specialists/) | Not stated | 90 days | S1 | HSE manager, HSE officer, Abu Dhabi |
| C-NEBOSH | NEBOSH general certificate or diploma | HSE staff | NEBOSH. Meets ADPHC Level 4 (general certificate) and Level 7 (diploma) qualification requirements [V](https://www.nebosh.org.uk/our-news-and-events/our-news/abu-dhabi-osh-framework-recognises-nebosh-qualifications/). Accepted as a qualification route in Dubai [V, DM-HSD-S3 section 6] | Does not expire | None | S1 | HSE manager, HSE officer. Market practice as an input to C-OHS-DM or C-OSHAD |
| C-IOSH | IOSH Managing Safely or equivalent | Supervisors, managers | IOSH. **Market practice**, no UAE rule found | Course-based | None | S1 | Optional for managers and foremen |
| C-CRANE | Crane operator certificate (tower, mobile) | Operators | EIAC-accredited persons certification body. DDA Circular 614 of 14 March 2025 [V](https://dda.gov.ae/-/media/5C148AD33E5949DC98B5BC5829B073DD.pdf) | One year at one certification body [SN](https://www.tuv-nord.com/fileadmin/Content/TUV_NORD_COM/TUEV_Middle_East/pdf/guidelines-for-customers.pdf). Check the DM guideline | 60 days | S1 | Operator (crane) |
| C-RIGGER | Rigger (level I or II) | Riggers | Same as C-CRANE | Same, UNVERIFIED | 60 days | S1 | Rigger |
| C-SIGNAL | Signalman (banksman) | Riggers, labourers | Same as C-CRANE | Same, UNVERIFIED | 60 days | S1 | Signalman, rigger |
| C-LIFTSUP | Lifting supervisor / appointed person | Foreman | Same as C-CRANE (DDA lists "supervisors") | UNVERIFIED | 60 days | S1 | Foreman on lifts |
| C-FORKLIFT | Forklift operator | Operators | Persons certification body, EIAC scheme per [SN](https://www.tuv.com/united-arab-emirates/en/lifting-machinery-equipment.html) | UNVERIFIED | 60 days | S1 | Operator |
| C-MEWP | IPAF PAL card (MEWP operator) | Operators | IPAF. Dubai Municipality requires a valid card; IPAF says DM now requires renewal every two years [SN](https://www.ipaf.org/en/news/dubai-municipality-mandates-pal-cards-mewp-operators). DM guideline DM-HSD-GU67 covers MEWPs | Two years in Dubai per IPAF [SN] | 60 days | S1 | Operator (MEWP), electrician and HVAC working at height from MEWPs |
| C-SCAFFOLD | Scaffold erector / scaffolder card | Scaffolders | Dubai Municipality code of construction safety practice, Chapter 8 [SN](https://www.dm.gov.ae/wp-content/uploads/2023/11/Code-of-Safety-ENG_.pdf). Card scheme UNVERIFIED (vendor sources only) | UNVERIFIED | 60 days | S1 | Scaffolder |
| C-SCAFINSP | Scaffold inspector | Scaffold inspector | Supported and suspended scaffolds must be inspected by a DM-approved third party, which issues a compliance certificate [SN](https://www.shuraa.com/scaffolding-licence-uae/) | UNVERIFIED | 30 days (tag renewal) | S1 | Scaffold inspector |
| C-ELEC | Electrician competency | Electricians | DEWA (Dubai) or ADDC (Abu Dhabi). Company enrolment is documented by DEWA [SN](https://dewa.gov.ae/en/about-us/service-guide/general-information/enrollment-of-consultants-contractors). Individual card rules: UNVERIFIED | UNVERIFIED | 90 days | S1 | Electrician, MEP engineer (electrical) |
| C-FIRE | Fire alarm and firefighting technician | Fire technician | Dubai Civil Defence (DCD). Technician certification and annual renewal reported by a commercial source [VS](https://www.dubaibusinessservices.com/?p=54735), no official DCD page found | Annual per [VS] | 60 days | S1 | Fire technician |
| C-WELDER | Welder qualification (ISO 9606 or equivalent) | Welders | Accredited test body. **Market practice**, not researched in UAE sources | UNVERIFIED | 60 days | S1 | Welder (steel works) |
| C-FIRSTAID | First aider | Any | Employers must put a first aid specialist in charge [SN](https://mohre.gov.ae/en/media-center/news/16/2/2022/human-resources-and-emiratisation-promotes-occupational-health-and-safety-standards-in-industrial-an). Training provider scheme UNVERIFIED | Typically two to three years, UNVERIFIED | 60 days | S1 | At least one per shift, per project policy |
| C-FIREWARDEN | Fire warden | Any | Market practice | UNVERIFIED | 60 days | S1 | Per project fire plan |
| C-SURVEY | Surveyor licence or professional membership | Surveyor | UNVERIFIED. No UAE rule found. RICS membership is market practice | UNVERIFIED | 90 days | S1 | Surveyor |
| C-LABTECH | Laboratory technician qualification | Lab technician | Laboratory accreditation is by EIAC (ISO/IEC 17025) for the lab. Individual card is market practice, UNVERIFIED | UNVERIFIED | 90 days | S1 | QA/QC lab technician |
| C-PMP | PMP, PMI-SP, RICS or equivalent professional credential | PM, planner, QS | PMI or RICS. **Market practice** | PMP: three years, UNVERIFIED | 90 days | S1 | Optional |

### 2.4 Company documents

| Code | Name (EN) | Issuing authority | Typical validity | Renewal lead (app default) | Sensitivity | Applies to |
| --- | --- | --- | --- | --- | --- | --- |
| O-TRADE | Trade licence | DET or Dubai free zone authority, DMT or ADDED in Abu Dhabi, other emirates | One year in Dubai mainland [SN](https://www.xero.com/ae/guides/dubai-trade-license-renewal/) | 60 days | S0 for status, S1 for the file | All companies |
| O-MOHRE-EST | MOHRE establishment card and classification (A, B, C) | MOHRE. Class C carries the highest fees and follows a violation history [V](https://u.ae/en/information-and-services/jobs/sector-of-employment/employment-in-the-private-sector/work-permits) | Not stated | 60 days | S1 | Employers |
| O-CLASS-DM | Contractor registration and classification (Dubai) | Dubai Municipality contractor register under Law No. 7 of 2025, linked to Invest in Dubai. No company may operate or present itself as a contractor unless licensed and registered [SN](https://www.mayerbrown.com/en/insights/publications/2025/09/dubai-overhauls-construction-sector-with-new-law-to-regulate-contracting-activities-what-employers-need-to-know-part-2) | UNVERIFIED | 90 days | S1 | Contractors in Dubai |
| O-CLASS-ADM | Contractor or consultant classification (Abu Dhabi) | DMT, Administrative Resolution 160 of 2018 [SN](https://chambers.com/articles/amendments-to-classification-requirements-for-engineers-and-contractors-in-abu-dhabi) | UNVERIFIED (older note says two years) | 90 days | S1 | Contractors and consultants in Abu Dhabi |
| O-DCD | Civil defence contractor approval and licence | Dubai Civil Defence. Annual registration per a commercial source [VS](https://www.dubaibusinessservices.com/?p=54735) | One year [VS] | 60 days | S1 | Fire and life-safety contractors |
| O-UTIL | Utility enrolment or approval (DEWA, ADDC, SEWA, FEWA) | DEWA enrolment page lists trade licence, VAT letter and qualification evidence [SN](https://dewa.gov.ae/en/about-us/service-guide/general-information/enrollment-of-consultants-contractors) | UNVERIFIED | 90 days | S1 | Electrical, plumbing, solar contractors and consultants |
| O-INS-PROJ | Project insurance: material damage (CAR-type) plus third-party liability | Licensed insurer. Dubai: Executive Council Resolution No. 28 of 2022, Arts. 4 to 6: required before a permit for new buildings, alterations of 300 m2 or more, demolition and shoring. Period runs from permit until one year after the completion certificate (Art. 5) [V](https://dlp.dubai.gov.ae/Legislation%20Reference/2022/Executive%20Council%20Resolution%20No.%20(28)%20of%202022%20Concerning%20the%20Insurance%20Policy%20Required.html) | Project life plus one year (Dubai) | 60 days before expiry or extension | S2 for premium and limits, S0 for status | Main contractor |
| O-INS-WORKER | Employer's liability for work injury | The employer must pay treatment and compensation for work injuries (Federal Decree-Law No. 33 of 2021, via u.ae) [V](https://u.ae/en/information-and-services/jobs/workplace-regulations/health-and-safety-at-workplace). A compulsory workmen's compensation **policy** was not confirmed in any official source | Annual, UNVERIFIED | 60 days | S2 | All employers (cover is market practice, UNVERIFIED as a legal duty) |
| O-INS-PI | Professional indemnity insurance | Insurer. Contract requirement, **market practice** | Annual | 60 days | S2 | Consultants |
| O-INS-DECENNIAL | Decennial liability cover | Reported as planned or required, UNVERIFIED [SN](https://www.simmons-simmons.com/publications/ck0a20xjqmx580b36bccknw4y/110419-mandatory-decennial-liability-insurance-in-the-uae) | Ten years | Not used in R1 | S2 | Contractors, consultants (later) |
| O-VAT | VAT registration (TRN) | Federal Tax Authority. No official statement on expiry found [SN](https://tax.gov.ae/en/services/vat.registration.aspx) | Treated as status-checked, not date-expiring | Re-verify yearly | S0 for the TRN | All VAT-registered companies (already in spec 07 `party_tax_profile`) |
| O-ISO | ISO 9001, 14001, 45001 certificates | Accredited certification body. **Market practice** | Three-year cycle with yearly surveillance, UNVERIFIED | 90 days | S1 | Contractors, consultants (pre-qualification input) |
| O-PERMIT | Authority permits, NOCs, licences for the project | Municipality, DEWA, civil defence, others | Per permit | Per permit | S0 | Project level. Already spec 02 `permit` (R1). Not a company document |

## 3. Per-role mapping (G+10 project)

**How to read.** `B` means the baseline set for every person: P-PASSPORT, P-RESVISA, P-EID, P-WORKPERMIT, P-EMPCONTRACT, P-HEALTHINS, P-MEDFIT, P-ILOE, plus P-INDUCTION for this project. A role row lists only what is added. "Law" marks items backed by a source I read. "Practice" marks market practice that a project may require by its own HSE plan. A project can change the matrix; the tenant stores it as `competency_requirement` (spec 06).

| Role | Company types | Adds to baseline | Basis |
| --- | --- | --- | --- |
| Project manager | Main contractor, MEP contractor, PMC, subcontractor | C-SOE, C-DM-ENG or C-ADM-ENG, C-DM-PCC (contractor staff), P-DEGREE. Optional C-PMP | Law (Dubai engineering system, Law 7 of 2025 reported), Practice for PMP |
| Project engineer | Contractors, consultants | C-SOE, C-DM-ENG or C-ADM-ENG, C-DM-PCC, P-DEGREE | Law (Dubai), Practice |
| Site engineer | Contractors, consultants | Same as project engineer | Same |
| MEP engineers (HVAC, electrical, plumbing and fire, ELV) | MEP contractor, MEP consultant | Same as engineer, plus C-ELEC for electrical, C-FIRE for fire systems where the authority requires | Law (engineers), UNVERIFIED for individual utility cards |
| QA/QC engineer and manager | Contractors | C-SOE, C-DM-ENG or C-ADM-ENG, P-DEGREE. Optional inspection or welding inspector credentials | Practice |
| HSE manager | Main contractor | C-OHS-DM (Dubai) or C-OSHAD (Abu Dhabi), C-NEBOSH or equivalent qualification route, C-FIRSTAID | Law. Dubai requires full-time safety personnel on construction sites and certified practitioners [V, DM-HSD-S3]. Federal: HSO for 100+ workers [V] |
| HSE officer | Main contractor, MEP contractor, large subcontractors | C-OHS-DM or C-OSHAD (general practitioner), C-NEBOSH general certificate, C-FIRSTAID | Law and Practice |
| Surveyor | Main contractor, consultant | C-SURVEY (UNVERIFIED), P-DEGREE | Practice |
| Planner | Main contractor, PMC | P-DEGREE. Optional C-PMP (PMI-SP) | Practice |
| QS | Contractors, PQS, consultant | P-DEGREE. Optional RICS (C-PMP slot) | Practice |
| Document controller | All parties | None beyond baseline | Practice |
| Foreman | Contractors, subcontractors | C-LIFTSUP where supervising lifts, C-FIRSTAID optional, C-IOSH optional | Law for lifting supervisors [V, DDA] |
| Chargehand | Contractors, subcontractors | Trade card for their trade (as the trade row below) | Practice |
| Operator (crane, forklift, MEWP, excavator) | Main contractor, rental or plant subcontractor | C-CRANE, or C-FORKLIFT, or C-MEWP. P-DRVLIC for road-going plant | Law for lifting [V, DDA]. MEWP and forklift [SN] |
| Rigger and signalman | Main contractor, lifting subcontractor | C-RIGGER, C-SIGNAL | Law [V, DDA] |
| Scaffolder | Scaffolding subcontractor | C-SCAFFOLD, work-at-height training | Practice and DM code [SN] |
| Electrician | MEP contractor, electrical subcontractor | C-ELEC (individual rules UNVERIFIED), C-MEWP if at height | Law UNVERIFIED |
| Plumber | MEP contractor, plumbing subcontractor | Trade test or certificate (UNVERIFIED), C-SCAFFOLD or work-at-height | Practice |
| HVAC technician | MEP contractor, HVAC subcontractor | Trade certificate (UNVERIFIED), refrigerant handling card where the authority requires, UNVERIFIED | Practice |
| Fire technician | Fire subcontractor | C-FIRE (DCD technician certification) | Law per commercial source [VS], no official page |
| Labourer | All contractors | B only, plus C-FIRSTAID or C-FIREWARDEN if appointed | Law baseline |
| Driver | Contractors, logistics subcontractors | P-DRVLIC (correct category for heavy vehicles) | Law [SN] |

## 4. Answers to the seven questions

### 4.1 Question 1: personal documents an employer must hold or track

**Passport.**

- Authority: the issuing country. UAE sources give no validity rule.
- Practice: the employer keeps a copy. The law is reported to bar an employer from withholding a worker's official documents, with a narrow exception while the employer processes a visa (Article 13 of Federal Decree-Law No. 33 of 2021, per commentary) [SN](https://www.legal500.com/developments/press-releases/can-an-employer-keep-your-passport-in-the-uae-heres-what-the-law-says/). UNVERIFIED: the article text itself was not read. **Check:** the [official labour law PDF on the MOHRE site](https://www.mohre.gov.ae/assets/download/3bde4984/Federal%20Decree-Law%20No.%2033%20of%202021%20Regarding%20the%20Regulation%20of%20Employment%20Relationship%20and%20its%20amendments_638990571068264034.pdf.aspx) in a real browser.
- Handled by: the PRO or mandoob for visa processing.

**Residence visa (ICP, emirate GDRFA).**

- Validity: UNVERIFIED for employment visas. The u.ae residence visa pages I tried returned 404.
- Consequence of expiry: a daily overstay fine of AED 50 after a grace period that depends on the category, per press summaries [SN](https://gulfnews.com/uae/government/uae-unifies-daily-fine-for-expiry-of-residence-visas-tourist-and-visit-visas-1.1691251991187). Sources disagree on grace periods (10, 30 or 60 days). UNVERIFIED. **Check:** ICP smart services page in a browser.
- Handled by: PRO.

**Emirates ID (ICP).**

- Renewal is allowed after expiry or up to six months before it [V](https://u.ae/en/information-and-services/visa-and-emirates-id/emirates-id).
- Fine: renewal more than one month after expiry costs AED 20 per day, up to AED 1,000 [V, same page].
- Handled by: PRO. People aged 15 and over must attend an ICP centre for fingerprints and signature [V, same page], so the PRO cannot do the whole job remotely.

**MOHRE work permit and labour card; employment contract.**

- Employers may not hire a worker without a MOHRE permit, and working without one is illegal [V](https://u.ae/en/information-and-services/jobs/sector-of-employment/employment-in-the-private-sector/work-permits).
- Most permits are valid two years. Renewal fees run from AED 250 to AED 3,450 by company class A, B or C [V, same page].
- Late issuance or non-renewal produces fines that must be paid before a permit is cancelled [V, same page]. The amount: AED 200 per month of delay, capped at AED 2,000, since Cabinet Resolution No. 21 of 2020, per press [SN](https://gulfnews.com/living-in-uae/ask-us/uae-labour-law-work-permit-not-renewed-the-company-faces-a-fine-of-dh200-per-month-1.1650033160744). An older 2017 report gives AED 100 per day. UNVERIFIED which is current.
- The page does not say how early to renew. It names Ministerial Decree No. 46 of 2022 for the offer and contract forms and for cases where an employer is not considered late [V, same page].
- MOHRE ran a two-month amnesty for violations before 1 September 2024 that exempted fines for establishments applying to renew permits [V](https://mohre.gov.ae/en/media-center/news/6/9/2024/mohre-offers-4-services-to-settle-the-status-of-violators-and-exempt-administrative-fines-during-two). It has ended.
- Handled by: PRO, usually through a Tas'heel or typing centre [SN](https://www.mohre.gov.ae/assets/download/20680003/human-resources-services-eng.aspx).

**Mandatory health insurance.**

- Abu Dhabi and Dubai have required employer-paid cover for years. Since 1 January 2025 every private-sector employer in the UAE buys a policy before a residence permit is issued or renewed [V](https://u.ae/en/information-and-services/health-and-fitness/Healthcare-access-and-insurance/getting-a-health-insurance). Policies run two years. The basic package is AED 320 a year [V, same page]. Workers whose permits predate 1 January 2024 are exempt until their residence is renewed [V, same page].
- Federal DHA and DOH roles: DHA regulates Dubai, DOH sets eligibility in Abu Dhabi [V, same page].
- MOHRE guidance (27 October 2026): a work permit is not issued or renewed unless a valid policy is verified, and the policy must stay valid for the whole permit [VS](https://www.morganlewis.com/fr/blogs/shiftingsandsoflaborlaw/2026/10/ministry-of-human-resources-and-emiratisation-clarifies-health-insurance-requirements-for-work-permit-procedures). This means an insurance lapse blocks the labour card, so the app should show both together.
- Penalty for no cover: not stated on the u.ae page.

**Medical fitness.**

- Applicants aged 18 and over take a test showing they are free from communicable diseases [V](https://www.dubai.ae/living/healthcare/medical-fitness-for-residence-visa). Dubai Health runs 23 centres. Validity is not stated.
- Handled by: PRO, with the worker attending.

**ILOE (unemployment insurance).**

- Employees in the federal and private sectors must subscribe. Fines: AED 400 for not subscribing and AED 200 for not paying premiums [V](https://www.dubai.ae/living/jobs-employment/involuntary-loss-of-employment). The worker pays the premium. Search coverage says the employee, not the employer, is responsible for enrolment [SN](https://mohre.gov.ae/en/media-center/news/19/9/2023/mohre-calls-on-eligible-citizens-residents-to-subscribe-to-unemployment-insurance-scheme-before-1st-). No new permit while fines are unpaid, per press [SN](https://khaleejtimes.com/uae/uae-no-new-work-permit-till-job-loss-insurance-fines-are-cleared-penalties-can-be-deducted-from-sa?amp=1).

**Driving licence.** Residents hold five-year licences [SN](https://u.ae/en/information-and-services/transportation/driving-and-licensing/get-a-driving-licence). Heavy vehicle drivers must be 20 or older, with medical fitness [SN](https://www.dubizzle.com/blog/cars/rta-laws-heavy-vehicle/). Handled by the driver or the HR mandoob.

**Site induction and safety training.**

- Employers must train workers on risks and post awareness material [V](https://u.ae/en/information-and-services/jobs/workplace-regulations/health-and-safety-at-workplace).
- Medical examinations every six months apply to workers exposed to occupational disease risks [V, same page].
- Establishments with 50 or more workers must keep injury and disease records, a hazard inventory and medical logs, and keep exposure records for at least five years after employment ends [V, same page].
- Injuries and deaths must be reported to MOHRE within 48 hours [V, same page].

**Other.**

- Mid-day work ban, 12:30 to 15:00 from 15 June to 15 September [V, same page].
- Labour accommodation registration for establishments with 50 or more workers earning AED 1,500 or less a month [SN](https://u.ae/en/information-and-services/jobs/employment-in-the-private-sector/labour-accommodation).
- Wages Protection System compliance is a permit condition [V, work permits page].

### 4.2 Question 2: role certifications

- **Engineers, Dubai.** Society of Engineers membership is required by a DM guideline [SN](https://www.dm.gov.ae/dubai-municipality-and-society-of-engineers-sign-mou/), and engineers must pass Dubai's technical proficiency tests. The Dubai Engineering Qualification System offers Engineering Cadre Accreditation and an Engineering Activities Permit [V](https://www.dm.gov.ae/?p=100084). In January 2026 DM and the Society signed a memorandum on assessing engineers for licences [SN](https://www.mediaoffice.ae/en/news/2026/january/15-01/dubai-municipality-signs-memorandum-of-cooperation-with-the-society-of-engineers). Dubai Law No. 7 of 2025, in force 8 January 2026, adds Professional Competency Certificates for contractors' technical staff and bars uncertified deployment [SN](https://www.dlapiper.com/en/insights/publications/2025/07/dubai-tightens-the-bolts). The grades and cycles are UNVERIFIED.
- **Engineers, Abu Dhabi.** DMT classifies engineers and contractors [SN](https://chambers.com/articles/amendments-to-classification-requirements-for-engineers-and-contractors-in-abu-dhabi). Details UNVERIFIED.
- **HSE, Dubai.** Employers must employ or appoint full-time safety personnel on construction sites [V](https://dmpmedia.dm.gov.ae/uploads/2025/12/DM-HSD-S3_Certification-Scheme-for-OHS-Practitioner_V1.pdf). The practitioner must hold a bachelor's degree in engineering plus a diploma in OHS or a NEBOSH, BSC, BCSP, Ofqual or NVQ diploma, with two years' experience (five years on the other routes), and pass the examination (60 percent overall, 50 percent on three elements). The certificate lasts two years [V, same PDF, sections 6, 8.4, 8.6].
- **HSE, Abu Dhabi.** ADPHC registers general practitioners, senior practitioners and auditors on TAMM after qualification verification and a competency assessment [V](https://www.mediaoffice.abudhabi/en/health/abu-dhabi-public-health-centre-launches-competency-based-regulatory-framework-for-registration-of-occupational-health-and-safety-specialists/). NEBOSH general certificate meets Level 4 and diploma meets Level 7 [V](https://www.nebosh.org.uk/our-news-and-events/our-news/abu-dhabi-osh-framework-recognises-nebosh-qualifications/). The older OSHAD-SF Mechanism 8.0 may be superseded [SN](https://www.slideshare.net/FeliciaClark10/abu-dhabi-occupational-safety-and-health-system-framework-oshadsf-mechanisms-mechanism-80-osh-practitioner-registration). NEBOSH and IOSH are **market practice** as project requirements.
- **Federal.** Construction employers with 100 or more workers must appoint a qualified health and safety officer (Ministerial Resolution No. 44 of 2022; duties in Administrative Decision No. 19 of 2023) [V](https://u.ae/en/information-and-services/jobs/workplace-regulations/health-and-safety-at-workplace).
- **Lifting personnel.** DDA Circular 614 (14 March 2025): crane operators, supervisors, riggers and signalmen must hold certification from EIAC-accredited persons certification bodies, and lifting equipment must be inspected by EIAC-accredited inspection bodies [V](https://dda.gov.ae/-/media/5C148AD33E5949DC98B5BC5829B073DD.pdf). DM guideline DM-HSD-GU48 is the Dubai Municipality source; I could not read it (the site returned HTML instead of the PDF).
- **MEWP.** Dubai Municipality requires PAL cards for operators and renewal every two years, per IPAF [SN](https://www.ipaf.org/en/news/dubai-municipality-mandates-pal-cards-mewp-operators).
- **Scaffolding.** Supported and suspended scaffolds need DM-approved third-party inspection [SN](https://www.shuraa.com/scaffolding-licence-uae/). A scaffolder card scheme is described only by vendors. UNVERIFIED.
- **Electricians.** DEWA documents company enrolment. Individual competency rules were not found in an official source [SN](https://dewa.gov.ae/en/about-us/service-guide/general-information/enrollment-of-consultants-contractors). Private substation work needs third-party competency certificates from EIAC-accredited bodies [SN](https://www.dewa.gov.ae/-/media/Files/PVT/Mandatory-requirements-for-enlisting-as-DEWA-approved-Private-11KV-Substation-Contractors.ashx).
- **Fire technicians.** A DCD-licensed company needs at least one in-house certified professional, technicians pass a DCD practical exam, and certificates renew annually, per a commercial source [VS](https://www.dubaibusinessservices.com/?p=54735). No official DCD page found.
- **Welders, first aiders, fire wardens, surveyors, lab technicians.** First aid supervision by a specialist is a labour-law duty [SN](https://mohre.gov.ae/en/media-center/news/16/2/2022/human-resources-and-emiratisation-promotes-occupational-health-and-safety-standards-in-industrial-an). Dubai has a first aid services manual (Administrative Resolution No. 7 of 2022) [SN](https://dlp.dubai.gov.ae/Legislation%20Reference/2022/Administrative%20Resolution%20No.%20%287%29%20of%202022%20Approving%20the%20Manual%20for%20Providing%20First%20Aid%20Services.html). The rest is market practice or UNVERIFIED.

### 4.3 Question 3: company documents

See section 2.4. Points that matter for the product:

- The Dubai project insurance resolution is specific: the policy must cover material damage and civil liability to third parties, cannot be cancelled or changed without Dubai Municipality approval, and runs until one year after the completion certificate [V](https://dlp.dubai.gov.ae/Legislation%20Reference/2022/Executive%20Council%20Resolution%20No.%20(28)%20of%202022%20Concerning%20the%20Insurance%20Policy%20Required.html). It does not mention workmen's compensation, so do not label it as such.
- Dubai Law No. 7 of 2025 makes registration on the Dubai Municipality contractor register a condition to operate as a contractor, and bars project owners from engaging unregistered contractors [SN](https://www.mayerbrown.com/en/insights/publications/2025/09/dubai-overhauls-construction-sector-with-new-law-to-regulate-contracting-activities-what-employers-need-to-know-part-2). This makes O-CLASS-DM a gate document for any subcontractor added in Dubai.
- Trade licence fine and grace period sources disagree (AED 200 to 250 a month, 30-day grace not codified) [SN](https://www.xero.com/ae/guides/dubai-trade-license-renewal/). Free zones set their own fines.
- VAT: spec 07 already covers TRN status through `party_tax_profile`. No official statement on a VAT certificate expiry date was found.

### 4.4 Question 4: what the main contractor checks at the gate

- No official gate-check standard was found. The rest of this section is practice, and counts as UNVERIFIED as a source.
- Practice in UAE projects: a gate pass or site access card requires a valid Emirates ID or visa and labour card copy, an induction record for the project, and competency cards for the work the person will do (lifting, MEWP, scaffold, electrical).
- The main contractor has a legal interest in other companies' lifting personnel, because DDA circular 614 warns of action against consultants and contractors when lifting rules are not met [V](https://dda.gov.ae/-/media/5C148AD33E5949DC98B5BC5829B073DD.pdf).
- **Recommended minimum the main contractor sees about another company's worker (a status, not a document):**
  - Site access status: `cleared`, `conditional` or `blocked`, set by the **employing** company's own compliance, shown with reason **categories** only (right to work, insurance, induction, role competency, medical).
  - For each competency the main contractor needs for a permit to work: the certificate type, a valid or expired flag and `valid_until`. These are not ID documents (spec 04 already says permit issuers see "competency and induction validity, no ID numbers").
  - For immigration documents: valid or not valid only, with no number and no expiry date. A date reveals visa timing that the host has no need to know.
  - Name, photo (for gate matching), employer, trade, and induction date.
  - The main contractor can raise a "request re-check" item to the employing company. It cannot open the document.

### 4.5 Question 5: privacy

**Status of the law.**

- Federal Decree-Law No. 45 of 2021 is in force from 2 January 2022 [V](https://u.ae/en/about-the-uae/digital-uae/data/data-protection-laws). The u.ae page says the UAE Data Office is the regulator and mentions cross-border rules, but not sensitive data or executive regulations.
- Executive regulations: a single secondary source reports none issued as of a 3 December 2026 portal check, with a new Federal Authority for Artificial Intelligence and Data created 14 June 2026 to finalise them [VS](https://business-ciso.com/blog/uae-pdpl-executive-regulations-status). One other site claims they are issued but cites no valid instrument. **UNVERIFIED. Check** the UAE legislation portal in a real browser.
- Free zones: DIFC (Law No. 5 of 2020) and ADGM run their own regimes outside the federal law [VS, same source]. They are GDPR-style, and consent is hard to rely on for employee data because it must be freely given [SN](https://cms.law/en/are/legal-updates/ADGM-Data-Protection-Regulations-what-businesses-need-to-know).

**Which of these data are personal or sensitive.**

- All identity and immigration documents are personal data (a name plus an identification number). Commentary lists health status, genetic condition, religious beliefs and criminal records as examples of protected data [VS](https://www.legal500.com/intelligence/united-arab-emirates/privacy/data-protection-and-employee-privacy-in-the-uae). Whether passport and Emirates ID numbers are "sensitive" is UNVERIFIED because Article 1 could not be read.
- Health: medical fitness results, health insurance policy details and injury records are health data. Treat as the highest tier within personal data.
- Photos and any biometric template (face, fingerprint for future kiosks) are biometric personal data.
- Role certificates and training records are personal data of low sensitivity.
- Wage, bank details and the contract's pay terms are financial personal data (S4).

**Lawful basis.**

- The general rule is consent, with exceptions in the law's Article 4 (secondary summaries list public interest and legal procedures; one lists employment and social protection obligations) [SN](https://cms.law/en/are/legal-updates/UAE-legal-reforms-new-UAE-data-protection-law). Other commentary says employers should obtain consent for employee data [VS](https://www.legal500.com/intelligence/united-arab-emirates/privacy/data-protection-and-employee-privacy-in-the-uae). **UNVERIFIED: counsel must confirm which exception covers processing needed for statutory employer duties (permits, insurance, safety).**
- Product position: the employing company is the controller of its staff documents and the platform is a processor. Sharing a document with a PRO inside the same company is within the controller. Sharing across companies needs a legal basis and is avoided by design (status only).

**Retention.**

- No PDPL retention period was found. The only verified retention figure is: exposure and injury records for at least five years after employment ends for establishments with 50 or more workers [V](https://u.ae/en/information-and-services/jobs/workplace-regulations/health-and-safety-at-workplace).
- Proposal: tenant-configurable retention with a floor of five years after offboarding for H&S-linked records, and a shorter default for copies of passports and IDs after the worker leaves the employer. The audit log keeps identifiers and hashes only (threat model D-14). Counsel confirms.

**Who may see documents.**

- Proposed rule is correct and matches existing spec text (spec 04 section on masking, spec 06 role table): the **employing organisation only** sees documents, through `worker:view_identity` with a reason code and an audit entry. All other organisations on the project see a status.
- Passports: the product must not model "original held by the employer". The law reportedly bars it [SN](https://www.legal500.com/developments/press-releases/can-an-employer-keep-your-passport-in-the-uae-heres-what-the-law-says/). Store scans only.

**Classification.**

| Item | Proposal | Reason |
| --- | --- | --- |
| Passport, Emirates ID, visa, labour card, driving licence (scan and number) | **S3**, not S4 | S01 section 3.5 defines S4 as wages and financial personal data and gates it with `worker:view_wage`. Moving identity documents to S4 would mix two permissions. S3 already means field encryption, a reveal reason and audit |
| Medical fitness result, health insurance policy, injury records | **S3 plus a `health` flag (proposed)** | Maps to the Dubai "Sensitive" level (health data) in data-classification section 2.4, so a government tenant ceiling can treat it more strictly |
| Employment contract file | S3 for the file, S4 for wage fields | Contract carries pay terms |
| Role certificates, training records | S1 for the file, S0 for the derived status | Low sensitivity, needed by permit checks |
| Compliance status (cleared, blocked, reason category) | S0 within the project | Contains no document content |
| Company documents | S0 for status, S1 for files, S2 for insurance premium and limits | Matches existing classes |
| Scope rule | New default: staff documents are visible only to the employing organisation (table class PRV) | Implements the owner's "not for everyone to see" |

### 4.6 Question 6: the PRO

**What the PRO does.**

- The PRO (public relations officer) or mandoob handles a company's dealings with government: MOHRE work permits and labour contracts, ICP and GDRFA residence visas and Emirates ID, medical fitness applications, trade licence renewals and amendments, insurance registration and ILOE, and expiry tracking calendars [SN](https://avyanco.com/pro-services-in-Dubai/). Typing or Tas'heel centres do the portal data entry, and the PRO follows up [SN](https://www.mohre.gov.ae/assets/download/20680003/human-resources-services-eng.aspx). All of this comes from job postings and service-provider pages, so it is practice, not law.
- Some steps need the worker present (Emirates ID fingerprints, medical test, visa stamping).
- In construction, the PRO is usually at the head office, not at the site. Spec 01 already lists a different "permits liaison (PRO)" role for **project permits and NOCs** (spec 02). Do not merge them. The staff-document PRO is a company-level role.

**Proposed "share with PRO" flow.**

1. The expiry engine marks a document `expiring` at the configured offsets. The company's site HR, timekeeper or HSE manager sees it on their dashboard. The button on the document row reads "Share with PRO".
2. The button creates a **PRO case**: subject (person), the document or documents, requested action (renew visa, renew labour card, renew Emirates ID, renew insurance, renew medical, other), target date (expiry minus a processing buffer), initiator and notes.
3. The case lands in the **PRO inbox** of the employing organisation. The PRO inbox belongs to an organisation-level role, not a project role. The PRO may have no project access.
4. The case grants the PRO read access to **only the documents named on the case**, for the life of the case, inside the same organisation. Every view is audited.
5. The PRO moves the case through `open`, `in progress`, `submitted to authority`, `completed` or `blocked`, and uploads the renewed document, which becomes the new version on the person's record. Completion clears the alert.
6. Later: an email notification is sent to the PRO's address. It carries **no document content**, only a link to the case. The existing secure external link design (spec 02, U-08: expiring, revocable, audited) fits. A PRO from an outside typing centre gets the same link type, scoped to one case.
7. Nothing leaves the app automatically. No MOHRE, ICP or GDRFA integration was found in public documentation. UNVERIFIED. The product records the outcome.

Edge cases to design:

- A guest subcontractor with no tenant needs a free organisation seat for its PRO.
- A person employed by a labour supply agency has two organisations. The employer on the work permit owns the case.
- Cases must show the cost of delay: AED 20 a day for Emirates ID, monthly work-permit fines [V and SN above], so the target date is visible.

### 4.7 Question 7: project organisation chart (market practice)

No official source defines this. It is a synthesis from the repository's role lists (spec 01 sections on parties and role catalogues, spec 04 section 2) and general UAE practice. It is UNVERIFIED as a source. The owner's scenario is a G+10 building.

| Party | Key positions a contact or responsibility matrix normally lists |
| --- | --- |
| Owner or developer | Project director or project manager, development or technical manager, finance contact, legal contact, authorised signatory |
| PMC (if appointed) | Project manager, deputy, planning engineer, cost manager or PQS lead, document controller, HSE adviser |
| Lead (architectural) consultant | Principal in charge, project architect, design manager, document controller |
| MEP consultant | Project lead, HVAC, electrical, plumbing and fire, ELV engineers |
| Structural engineer | Lead structural engineer |
| Supervision team (consultant) | Resident engineer, resident architect, MEP inspector, structural inspector, QS inspector, HSE adviser |
| Main contractor | Contracts manager or project director, project manager, construction manager, project engineers, site engineers, planner, QS and commercial manager, procurement officer, QA/QC manager and engineers, lab technician, HSE manager and officers, document controller, surveyor, permits liaison, timekeeper, store keeper, foremen |
| MEP contractor | MEP manager, discipline engineers (HVAC, electrical, plumbing, fire, ELV), QA/QC, HSE officer, document controller, testing and commissioning engineer, foremen |
| Subcontractors by system (fire, CCTV and security, electrical boards, plumbing, HVAC, lifts, facade, others) | Subcontract project manager, site engineer, HSE officer, supervisor or foreman |
| Authorities (record-only) | Named case officer or inspection contact where known |

Chart rules proposed:

- Each position is a `position` on the project held by a participant, so the chart reads from data already in spec 01 (`participant`, role assignment) plus U-39 (responsibility matrix, R1).
- The chart shows name, company, position and a work phone or in-app contact only. Personal phone numbers and emails follow a visibility setting. Document data never appears.
- A vacant mandatory position is shown as a gap.

## 5. Spec mapping: implications for the app

| # | Finding | Where it lands | Status | Proposed release |
| --- | --- | --- | --- | --- |
| 1 | Person document register for every staff member, not only labourers | Spec 06 `worker_document` is R3 and only for `worker` (labourers are records, not users). Engineers are users with `participant` rows. Needs one `person_document` model that covers both | **Partly covered** (model exists, wrong scope and release) | **Demo and R1**: metadata, scan attachment, issue and expiry dates, verification status. Identity-number fields encrypted but may be demo-only fake values |
| 2 | Role certificates and a competency matrix by role | Spec 06 `worker_certificate`, `competency_requirement` (R3). Spec 04 uses manual permit-holder competency until U-21 (R2) | **Partly covered** | Demo and R1: seed the catalogue in section 2 and the role matrix in section 3. R2: gate permits (U-21). R3: full verification workflow |
| 3 | Company documents with expiry (trade licence, classification, insurance, ISO, civil defence, utility) | Spec 01 `organisation` holds the trade licence. Spec 05 tracks bonds and insurance expiry (R2). Spec 02 tracks permits. No generic company document register | **Partly covered** | Demo and R1: `company_document` using the same engine. Dubai project insurance (Res. 28 of 2022) and contractor registration (Law 7 of 2025) as seeded types |
| 4 | Expiry alerts to the owning company, at 90, 60 and 30 days | Spec 06 BP-8.1.2 (R3), rule-pack parameter `labour.expiry.alert_days`. ADR-0015 notifications and My Work inbox | **Partly covered** | Demo and R1, generic across person and company documents. Offsets per type from the catalogue |
| 5 | "Share with PRO" button, PRO inbox, later email link | Spec 01 has a different "permits liaison (PRO)" role for authority permits. No company-level PRO role, no case entity | **Gap** | Demo and R1: PRO case, organisation-level PRO role, in-app inbox. Later: email link using the U-08 secure link design. Rename in specs to avoid a clash with C-4 "permit" naming |
| 6 | Project organisation chart | Spec 01 has `participant` and role assignments. U-39 responsibility matrix (R1) is related but is about routing, not a chart | **Partly covered** | Demo and R1: chart view over `participant` plus `position`. No document data |
| 7 | Documents visible only to the employing organisation, others see a status | Spec 04 privacy table and spec 06 permissions already say this for ID documents | **Covered** in principle. The status contract (`cleared`, `conditional`, `blocked` with reason categories) is not defined | R1: define `site_access_status`. R2: use at kiosks and in PTW rosters |
| 8 | Classification of staff documents | `docs/security/data-classification.md` lists passport, visa, labour card and Emirates ID as S3 | **Partly covered** | Decide now: keep S3, add `health` flag, add PRV scope default. Update the data classification page and spec 01 section 3.5 |
| 9 | Passport must not be held by the employer | Not in any spec | **Gap** | R1: do not model physical custody. Add a design note to spec 06 |
| 10 | Emirate-specific rules (Dubai OHS certification, ADPHC registration, Dubai engineers, Law 7 of 2025) | ADR-0006 rule packs and spec 06 rule-pack parameters | **Partly covered** | Demo: Dubai and Abu Dhabi profiles for the catalogue. Rules text stays UNVERIFIED until verified |
| 11 | Insurance and permit coupling: a health insurance lapse blocks the work permit | Not modelled | **Gap** | R1: show linked documents together on the person page and in the PRO case |
| 12 | Retention and erasure, audit log vs PDPL | Threat model D-14, ADR-0005 | **Partly covered** | Later, with counsel. Demo uses synthetic data only |
| 13 | Demo seed with synthetic staff | L-041 demo persona work | **Gap** | Demo: seed 30 to 60 synthetic persons across parties, obviously fake document numbers (for example an Emirates ID in the format `784-0000-0000000-0`), expiry dates spread across valid, expiring and expired, labelled `synthetic` |
| 14 | Tenant classification ceiling | Data classification section 3 | **Covered** | Staff documents inherit the ceiling. A government tenant at `SENSITIVE` blocks S3 export unless enabled |
| 15 | Project-level induction and training records | Spec 04 `induction` (R1 named person, R2 `worker_id`) | **Covered** | R1 |
| 16 | Government and authority integrations to check document validity | Not found in public sources | **Gap, unverified** | Later. Manual entry in R1 |

## 6. Recommended minimum for the demo and R1

1. Pull `person_document`, `person_certificate` and `company_document` into R1 as one document engine. Keep payroll, WPS and camps at R3.
2. Seed the catalogue (section 2) and the role matrix (section 3) as reference data, with Dubai and Abu Dhabi profiles.
3. Expiry alerts through the notification inbox (ADR-0015), per-type offsets.
4. PRO case with an organisation-level PRO role and an in-app inbox. Email links later.
5. Compliance status per person and per company, with the minimum visible to others set out in section 4.4.
6. Organisation chart view over participants and positions.
7. Documents visible to the employing organisation only (PRV), S3 with a health flag, reveal with reason, audit.
8. Demo data fully synthetic.

## 7. Open questions for the owner and counsel

- Whether any other party (for example the client's PMC) may see the **document** itself under a signed data-sharing agreement. Proposal: no.
- Retention after a worker leaves the employer, and for a worker redeployed across projects. Counsel.
- Whether the product sells a "PRO service" later (external typing centre network). Business question.
- Which exception under the federal law covers statutory employer processing. Counsel.

## 8. Pages to verify in a real browser

These returned errors or could not be read from the cloud, or I saw them only in search summaries.

- [UAE legislation portal, PDPL text](https://uaelegislation.gov.ae/en/legislations/1972) (HTTP 403 for both the page and the download). Needed: Articles 1, 4, 7, 8, 15, 22 and the executive regulations list.
- [MOHRE labour law PDF](https://www.mohre.gov.ae/assets/download/3bde4984/Federal%20Decree-Law%20No.%2033%20of%202021%20Regarding%20the%20Regulation%20of%20Employment%20Relationship%20and%20its%20amendments_638990571068264034.pdf.aspx) for Article 13 (documents) and the penalty articles.
- [u.ae renewing your residence visa](https://u.ae/en/information-and-services/visa-and-emirates-id/residence-visas/general-provisions-for-the-residence-visa/renewing-your-residence-visa) (HTTP 404). Needed: validity, renewal timing, fines and grace periods.
- [u.ae work injury compensation](https://u.ae/en/information-and-services/jobs/employment-in-the-private-sector/work-injury-compensation-in-the-uae) (404) and [Ministerial Resolution 44 of 2022 PDF](https://u.ae:443/-/media/Information-and-services/Jobs/Ministerial-Resolution-No-44--of-2022-1.pdf) (404). Needed: HSO qualifications, first aid, training and record rules.
- [Dubai Municipality GU48 lifting guideline](https://www.dm.gov.ae/wp-content/uploads/2025/02/DM-HSD-GU48-ECLA2_Technical-Guidelines-for-Examination-and-Certification-of-Cranes-Hoists-Lifts-and-Other-Lifting-Equipment_V5.pdf) (returned an HTML page): operator, rigger and signalman certification and validity.
- [Dubai Municipality MEWP guideline V2.0](https://dmpmedia.dm.gov.ae/uploads/2021/05/DM-HSD_GU67_MEWP2_Technical-Guidelines-for-Mobile-Elevated-Work-Platforms_V2.0.pdf) and the [IPAF news item](https://www.ipaf.org/en/news/dubai-municipality-mandates-pal-cards-mewp-operators) (HTTP 403).
- [DEWA enrolment and electrical competency pages](https://dewa.gov.ae/en/about-us/service-guide/general-information/enrollment-of-consultants-contractors) and the DEWA PDF at the RfxDownload link (403): individual electrician rules.
- Dubai Civil Defence service pages (find the current URL in a browser): contractor approval, technician certification and renewals. No official page was found at all.
- [Dubai Law No. 7 of 2025 on the official Dubai legislation portal](https://dlp.dubai.gov.ae): contractor register, competency certificate grades and deadlines (I read only law-firm summaries; the Tamimi article redirected).
- [Dubai Municipality Engineering Qualification System services](https://www.dm.gov.ae/?p=100084): validity and fees of the engineer accreditation.
- [ADPHC and TAMM OSH practitioner registration](https://www.mediaoffice.abudhabi/en/health/abu-dhabi-public-health-centre-launches-competency-based-regulatory-framework-for-registration-of-occupational-health-and-safety-specialists/) detailed requirements, validity and whether it is mandatory. The announcement does not say.
- [Society of Engineers UAE](https://www.dm.gov.ae/dubai-municipality-and-society-of-engineers-sign-mou/) membership validity, and Abu Dhabi rules.
- [government.ae medical fitness PDF](https://government.ae/-/media/Information-and-services/visa-and-emirates-id/Examination-of-Medical-Fitness-for-Residency-Visa.pdf) (HTTP 503): validity period of the result.
- [Federal Tax Authority VAT page](https://tax.gov.ae/en/services/vat.registration.aspx): whether the registration certificate has an expiry date.
- [DIFC Data Protection Law](https://government.ae/-/media/Documents-2022/Data_Protection_Law_final--DIFC.pdf) and the [ADGM Data Protection Regulations](https://assets.adgm.com/download/assets/Overview+of+the+ADGM+Data+Protection+Regulations+2021+Brochure.pdf/b131764858a111efb6605e7c57113ad4): employment and special-category grounds. I read only summaries.
