# AI hints on UAE codes: corpus, licensing, feasibility and phasing

Research for L-045. Date of research: 2026-12-07. Nothing in the repository was changed.

Conventions used below:

- Every factual claim carries a link. A claim I could not confirm from a page I actually fetched is marked UNVERIFIED, with how to check it.
- "Industry source" marks a non-official source used because no official text was reachable.
- "Not legal advice": the licensing findings are a reading of public terms. Counsel must confirm them (UAE counsel for the government texts, and the standards bodies in writing for the referenced standards).

## 1. Summary

- **Leader's position holds.** A hint that says "this violates the code" needs a clause retrieved from the current text. The evidence below says why: the code is a stack of a local code, a federal fire code and several foreign standards, and the key numbers (spacing, thickness) sit in the foreign standards.
- **Counts.** Of 29 documents in section 3 (F2 is not a document): 12 are government or authority texts that are free to download but carry no machine-use terms I could find (usable, conditional on written confirmation); 1 is mixed (A1, Abu Dhabi's code: local amendments conditional, ICC base text needs a licence); 9 are referenced foreign standards that are paid and need a licence; 7 could not be verified at all. None is confirmed "not usable" for a stated reason, except by default: a paid standard with no AI licence is not usable until one is bought.
- **The two examples need two different corpora.** Smoke detector spacing comes from NFPA 72 (paid) through the UAE Fire and Life Safety Code. Slab thickness comes from ACI 318-19 (paid) through Dubai Building Code Part F. The free government texts alone cannot support either hint with a clause number.
- **The checks split** (25 typical checks, section 5): 40 percent need text only, 20 percent need symbols and counts, 24 percent need geometry to scale, 16 percent need calculation.
- **State of the art is weak on exactly the checks the owner named.** Published 2026 benchmarks show text reading is good and symbol counting and cross-sheet reasoning are not (section 6).

## 2. How to read the licensing column

- **Usable (conditional)**: free to download from the authority, government copyright notice, no clause found on machine processing, retrieval indexes or commercial quoting. Two legal arguments help but neither is a licence: the UAE copyright law excludes official documents such as laws, regulations and decisions from protection ([Federal Decree-Law 38 of 2021, Art. 3(2), Official Gazette text](https://www.agip.com/UploadFiles/Laws/UAE/UAE-Copyright-LAW-2021-English.pdf)), and Dubai promulgated the code by decree with binding force ([Decree 45 of 2021, Dubai Legislation Portal](https://dlp.dubai.gov.ae/Legislation%20Reference/2021/Decree%20No.%20(45)%20of%202021%20Concerning%20the%20Dubai%20Building%20Code.html)). Against that, the authority site still states copyright ([DM building publications page](https://www.dm.gov.ae/municipality-business/building-publications/): "Copyright © 2026 Dubai Municipality, all rights reserved"), its terms say UAE copyright law protects the site contents and are silent on reuse and scraping ([DM terms](https://www.dm.gov.ae/website-policies/terms-and-conditions/)), and the UAE has no text-and-data-mining exception for AI ([Chambers 2026, UAE](https://chambers.com/practice-guides/guides/ai-intellectual-property-2026/uae/law-and-practice)). Recommendation: ask each authority for a one-page written permission. It is cheap and removes the argument.
- **Licence needed**: copyrighted and sold by a standards body. Quoting clauses in a SaaS needs a licence that covers it.
- **Unverified**: I could not reach or confirm the document.

## 3. Inventory (question 1 and 2)

Fetch problems are listed in section 9. "Mandatory" means the authority says so or the legal instrument makes it binding.

### 3.1 Dubai

| # | Document | Publisher, edition | Scope | Status | Licensing class |
| --- | --- | --- | --- | --- | --- |
| D1 | Dubai Building Code (DBC), Parts A to K | Dubai Municipality (DM), 2021 edition ([DM page](https://www.dm.gov.ae/dubai-building-code/)) | All building design in Dubai incl. free zones and DIFC ([Decree 45/2021](https://dlp.dubai.gov.ae/Legislation%20Reference/2021/Decree%20No.%20(45)%20of%202021%20Concerning%20the%20Dubai%20Building%20Code.html), Art. 3 to 5). Parts: A General, B Architecture, C Accessibility, D Vertical transportation, E Envelope, F Structure, G Incoming utilities, H Indoor environment, J Security, K Villas ([DDA summary](https://dda.gov.ae/-/media/B6D27743B4FC484C80BF40509A6F3D55.pdf)) | Mandatory. Relies mainly on BS EN and American codes (DDA summary) | Usable (conditional). The PDF link on the DM page returns an HTML page to cloud fetches, so I did not read the clause text (section 9) |
| D2 | UAE Fire and Life Safety Code of Practice (FLSC) | Ministry of Interior, General Command of Civil Defence. First edition 2011; a 2017 update was launched ([The National, industry source](https://www.thenationalnews.com/uae/environment/uae-fire-safety-and-life-protection-code-undergoes-major-changes-1.643989)). A 2018 edition is cited by DM and DDA documents (UNVERIFIED: not confirmed on a page I read) | Whole UAE. Cross-referenced throughout the DBC (DDA summary). DDA says compliance is mandatory for construction, modification and demolition | Mandatory | Usable (conditional). Official copy is linked from [ICC's UAE page](https://www.iccsafe.org/international/global-building-codes/united-arab-emirates/); the u.ae page I tried returned 404. I found no official text I could read |
| D3 | Al Sa'fat Dubai Green Building System, 2nd edition | DM, January 2023 ([DM document page](https://www.dm.gov.ae/documents/al-safat-dubai-green-building-system-2nd-edition/)) | Green building requirements. Part of the DBC now carries the Al Sa'fat minimums (DDA summary, Parts E and H) | Mandatory in Dubai. Status wording not stated on the page, UNVERIFIED | Usable (conditional) |
| D4 | DM Seismic Design Code, Wind Code, Soil and Foundation Testing Regulations, Structural Codes and Regulations | DM, undated ([DM publications](https://www.dm.gov.ae/municipality-business/building-publications/)) | Legacy structural guidance. The structural guideline I downloaded cites BS 8110 and BS 6399, so it predates DBC Part F, which adopts US codes (DDA summary). The DBC repeals contradicting older requirements ([Decree 45/2021](https://dlp.dubai.gov.ae/Legislation%20Reference/2021/Decree%20No.%20(45)%20of%202021%20Concerning%20the%20Dubai%20Building%20Code.html), Art. 8) | Superseded where it conflicts. Which parts survive is UNVERIFIED | Usable (conditional) but do not index as current without counsel's view |
| D5 | Dubai Universal Design Code / Guide for Built Environment | DM, undated ([DM publications](https://www.dm.gov.ae/municipality-business/building-publications/)) | DBC Part C replaces the building-design aspects of it (DDA summary) | Superseded for building design | Usable (conditional) |
| D6 | DM Code of Construction Safety Practice and Construction Work Safety Guide | DM ([DM publications](https://www.dm.gov.ae/municipality-business/building-publications/)) | Site HSE in Dubai | Mandatory for Dubai sites, UNVERIFIED wording | Usable (conditional) |
| D7 | DEWA Regulations for Electrical Installations | DEWA, 2017 edition, supersedes the 1997 edition ([DEWA PDF](https://dewa.gov.ae/-/media/DEWA_Regulations_for_Electrical_Installations_2017_Edition.ashx), per a search summary only; the page returned 403 to me). The DBC incorporates the relevant clauses ([DEWA circular](https://dewa.gov.ae/-/media/Files/Consultants-and-Contractors/Circulars/Dubai-Building-Code-Circular-EN.ashx), search summary) | Electrical design and connection in Dubai | Mandatory | Usable (conditional). UNVERIFIED: edition and any later amendment |
| D8 | DEWA water regulations and circulars | DEWA ([circulars page](https://dewa.gov.ae/en/builder/useful-tools/dewa-circulars)) | Water supply and metering | Mandatory | UNVERIFIED (403) |
| D9 | SIRA Preventative Systems Manual, v3.1 summarised in DBC Part J | SIRA (DDA summary) | Security and CCTV by building type | Mandatory in Dubai, per DDA summary | UNVERIFIED: the manual itself, which is "latest online version" |

### 3.2 Abu Dhabi

| # | Document | Publisher, edition | Scope | Status | Licensing class |
| --- | --- | --- | --- | --- | --- |
| A1 | Abu Dhabi International Building Code (ADIBC) | Department of Municipalities and Transport (DMT). ICC says Abu Dhabi's codes are based on the 2009 I-Codes and copies are on the DMT website ([ICC](https://www.iccsafe.org/international/global-building-codes/united-arab-emirates/)). The "ADIBC 2013" label appears only on third-party pages. I found no official DMT PDF and no confirmation of a newer code | Abu Dhabi emirate | Mandatory | Mixed: Abu Dhabi amendments are Usable (conditional); the underlying ICC model code needs an ICC licence ([ICC terms](https://iccsafe.org/about/terms-of-use/) bar data mining and commercial reuse without consent). Current edition UNVERIFIED |
| A2 | UAE FLSC as enforced by Abu Dhabi Civil Defence | Federal text (D2). ADCD requirements point to NFPA ([low-authority forum post](https://groups.google.com/g/compealarlawn/c/ZbXKihA5BIE)) | Abu Dhabi | Mandatory | As D2. ADCD-specific requirements UNVERIFIED |
| A3 | Estidama Pearl Building Rating System, Design and Construction, version 1.0 (April 2010) | Urban Planning Council / DMT. A DMT page says an Executive Council decision in May 2010 required new buildings to comply with the Pearl rating (per a search summary; the DMT page I tried returned 404) | Abu Dhabi | Mandatory minimum Pearl level, UNVERIFIED | Usable (conditional). Only unofficial copies of v1.0 reached ([Scribd](https://www.scribd.com/document/659914545/PBRS-Version-10) is an unofficial copy, do not use) |
| A4 | OSHAD-SF, version 3.1, March 2017 | Abu Dhabi Public Health Centre (ADPHC) with DMT as construction-sector regulator ([DMT page](https://dmt.gov.ae/adm/Environment-Healthy-Safty)). Footer: "© 2023 Abu Dhabi Government, all rights reserved" | Site HSE in Abu Dhabi | Mandatory for construction entities there | Usable (conditional). No download link on the DMT page; the ADPHC legislation page was not read |
| A5 | Abu Dhabi electricity wiring regulations, distribution-company requirements (ADDC, AADC) | Distribution companies. Only Scribd copies surfaced ([example](https://www.scribd.com/document/496217579/Ad-Electrical-Code), unofficial) | Abu Dhabi, Al Ain | Mandatory | UNVERIFIED |

### 3.3 Sharjah and the northern emirates

| # | Document | Publisher, edition | Scope | Status | Licensing class |
| --- | --- | --- | --- | --- | --- |
| S1 | SEWA wiring regulations | Sharjah Electricity, Water and Gas Authority. A third edition of 2019 per Scribd uploads (unofficial) | Sharjah | Mandatory | UNVERIFIED. Check sewa.gov.ae in a real browser |
| S2 | Sharjah building regulations and Civil Defence rules | Sharjah Municipality, Sharjah Civil Defence | Sharjah | Mandatory | UNVERIFIED. Only Sharjah Safety Authority (SPSA/OSHJ) guidelines surfaced, e.g. [High-rise buildings OSHJ-GL-11](https://mc.spsa.shj.ae/Media/documents/VnQxnb3k40x6CZsqTISQ_High-rise%20buildings%20OSHJ-GL-11%20V7.pdf) |
| S3 | RAK Building Regulations and Construction Specifications (Architectural), V4 2023, and an update dated 22.05.2026 | Ras Al Khaimah Municipality ([V4 2023](https://mun.rak.ae/wp-content/uploads/2024/09/Building-Regulations-and-Construction-Specifications-Architecture-Requirments-V4-2023-.pdf), [2026 update](https://mun.rak.ae/wp-content/uploads/Final-Updated-Architectural-Regulation-English-22.05.2026.pdf)) | RAK | Mandatory | Usable (conditional). I did not read them |
| S4 | Ajman, Umm Al Quwain, Fujairah building rules | Each municipality | Each emirate | Mandatory | UNVERIFIED. ICC says each emirate enforces its own codes ([ICC](https://www.iccsafe.org/international/global-building-codes/united-arab-emirates/)); I found no source for these three |
| S5 | Etihad Water and Electricity (northern emirates) LV installation specification | EtihadWE ([Arabic PDF](https://www.etihadwe.ae/ar/About/Regulations/SiteAssets/مواصفات%20التركيبات%20الكهربائية%20للجهد%20المنخفض.pdf)) | Northern emirates | Mandatory | UNVERIFIED, Arabic, not read |

### 3.4 Federal and cross-emirate

| # | Document | Publisher, edition | Scope | Status | Licensing class |
| --- | --- | --- | --- | --- | --- |
| F1 | TDRA Building Telecommunications Network Box Specification Manual | TDRA, updated May 2024, combining DBC and Abu Dhabi requirements ([SAMENA report, industry source](https://www.samenacouncil.org/samena_daily_news?news=100847)) | In-building telecom | Mandatory, UNVERIFIED | Usable (conditional); tdra.gov.ae not read |
| F2 | UAE Copyright law (for the licensing argument) | Federal Decree-Law 38 of 2021 | n/a | n/a | n/a |

### 3.5 Standards adopted by reference

These carry the numbers that most hints depend on. All are copyrighted.

| # | Standard | Used for | Evidence it is referenced | Seller, price evidence | Licensing class |
| --- | --- | --- | --- | --- | --- |
| R1 | NFPA 72 (fire alarm), 2019 cited by industry; 2022 and 2025 editions exist | Detector spacing, placement | UAE FLSC sends consultants to NFPA 72 ([Burns and Wilcox, industry source](https://internationalfireandsafetyjournal.com/detector-placement-burns/)) | NFPA. 2022 edition retail US$154 to 218 ([ICC store](https://shop.iccsafe.org/nfpa-72-national-fire-alarm-and-signaling-code-2022-edition.html)). Free read-only access exists but text cannot be downloaded or copied ([ENR](https://www.enr.com/articles/62434-help-preserve-what-makes-us-buildings-safe)) | Licence needed. NFPA's AI terms not found: UNVERIFIED |
| R2 | NFPA 13, 14, 20, 101 and others (sprinklers, standpipes, pumps, life safety) | Fire protection design | FLSC, same article | NFPA | Licence needed |
| R3 | ACI 318-19 | Concrete design, minimum thicknesses, cover | DBC Part F "now align with ACI 318-19" (DDA summary) | ACI. US$309 list, US$278 member ([ICC store](https://shop.iccsafe.org/aci-318-19-building-code-requirements-for-structural-concrete-and-commentary.html)). Digital ACI 318 PLUS ([ACI](https://concrete.org/publications/aci318plus.aspx)) | Licence needed. ACI's AI terms not found: UNVERIFIED |
| R4 | ASCE 7-16 | Loads, wind, seismic, robustness | DBC Part F (DDA summary) | ASCE | Licence needed, terms not read |
| R5 | BS EN (Eurocode geotechnics, plumbing, vertical transportation) and BS 7671 (IET wiring regulations) | Geotechnics, wiring, drainage | DBC Parts F, G, H (DDA summary) | BSI and IET. BSI sells tailored licences incl. "incorporating standards information into online and software products"; its page says nothing on AI ([BSI licensing](https://knowledge.bsigroup.com/pages/licensing)) | Licence needed. Ask BSI: BSI copyright team (contact via bsigroup.com) |
| R6 | ASHRAE 62.1, 90.1 and related | HVAC | DBC Part H (DDA summary) | ASHRAE | Licence needed, terms not read |
| R7 | ASME A17.1 or EN 81 | Lifts | DBC Part D (DDA summary) | ASME, BSI | Licence needed |
| R8 | ICC 2009 International Codes (Abu Dhabi base) | Abu Dhabi building and fire | [ICC](https://www.iccsafe.org/international/global-building-codes/united-arab-emirates/) | ICC. Its terms bar "data mining, robots, or similar data gathering" and commercial reuse without written consent ([ICC terms](https://iccsafe.org/about/terms-of-use/)) | Licence needed |
| R9 | ISO standards referenced by TDRA and DBC Part G | Telecom | DDA summary | ISO | Licence needed |

Evidence on standards bodies and AI: DIN says "It is currently not permitted to use standards in artificial intelligence (AI)" and plans an AI licence from Q4 2025 ([DIN Media](https://support.dinmedia.de/en/support/solutions/articles/80001170855-import-and-use-of-standards-in-chatgpt-and-ai)). DIN is not a UAE source, but it shows the direction: expect an AI-specific licence, priced per audience, not a retail book price. I found no published AI licence price for NFPA, ACI, ASCE, BSI or ICC.

## 4. The two owner examples (question 3)

### 4.1 Smoke detector spacing

- **What the UAE code does.** The FLSC sets minimums and sends detailed criteria to NFPA 72 (clause 2.2.4 in the industry article), and limits spot smoke detector installation height to 10 m (Figure 8.8) ([Burns and Wilcox, industry source](https://internationalfireandsafetyjournal.com/detector-placement-burns/)). I did not read the FLSC itself, so these clause numbers are UNVERIFIED. How to check: open the official FLSC PDF in a browser and read Chapter 8 and clause 2.2.4.
- **The governing number.** NFPA 72 (2019) 17.7.3.2.3.1: flat ceiling, nominal 9.1 m spacing, no point further than 0.7 times spacing (6.4 m) from a detector. The same article cites 17.7.3.2.1 (wall-mounted detectors within 305 mm of the ceiling), 17.7.3.2.4.2 (a ceiling is flat if beams are 10 percent or less of ceiling height) and an irregular-area allowance up to 12.5 m. All from an industry source, UNVERIFIED against NFPA's text. How to check: NFPA free-access reading of the edition the project references.
- **Why a hint is hard.** The 9.1 m is a listed-spacing default. The actual limit depends on the detector's listing, ceiling height, beams, airflow and the edition the authority accepts. The DBC "lists a few exceptions to the current UAE FLSC accepted by DCD" (DDA summary), so a clause from the FLSC alone can be overridden by DBC Part H. A safe hint is: "Detector spacing on sheet X measures about 11 m; NFPA 72 nominal is 9.1 m; confirm against the detector listing". The model must also know the ceiling type from another sheet.

### 4.2 Minimum slab thickness

- **What the UAE code does.** DBC Part F adopts US codes for structure, and "concrete design requirements now align with ACI 318-19" (DDA summary). The DBC text with its own clause numbers was not readable by me (the DM PDF returns HTML to cloud fetches). UNVERIFIED whether Part F states its own minimum slab thickness or only references ACI. How to check: open the DBC PDF, Part F, concrete section.
- **The governing numbers (ACI 318-19, secondary sources).** One-way solid slabs, Table 7.3.1.1: l/20 simply supported, l/24 one end continuous, l/28 both ends continuous, l/10 cantilever, with a factor (0.4 + fy/100,000) for steel other than 60,000 psi, and no limit applies if the deflection calculation of 7.3.2 is satisfied ([ideCAD](https://idecad.atlassian.net/wiki/spaces/IKP/pages/1530430040)). Two-way slabs without interior beams, Table 8.3.1.1: 125 mm without drop panels, 100 mm with drop panels, per two secondary sources ([lecture notes](https://uomus.edu.iq/img/lectures21/MUCLecture_2023_121642800.pdf)); the table's exact entries were not confirmed. How to check: ACI 318 PLUS or the printed code.
- **Other sources that set a slab thickness.** Fire resistance period for the structure (FLSC) and cover for the exposure class both bear on thickness. UNVERIFIED which clause numbers.
- **Why a hint is hard.** The tabulated thickness is a deemed-to-satisfy minimum, not a floor: a thinner slab can pass with a deflection calculation. The hint therefore has to say "below the tabulated minimum, so the designer must show the deflection check", not "violates the code". It needs span (geometry), support condition, steel grade and the calculation on the structural sheets.

## 5. Typical checks (question 3, second part)

Class (a) text only, (b) symbols and counts, (c) geometry to scale, (d) engineering calculation. The class is the highest capability the check needs.

| # | Check | Discipline | Class |
| --- | --- | --- | --- |
| 1 | Title block complete: project, sheet number, scale, date, revision, stamps | All | a |
| 2 | Revision table and clouds match the register and transmittal | All | a |
| 3 | Sheet index and drawing register consistent | All | a |
| 4 | Section and detail callouts point to sheets that exist | All | a |
| 5 | Legend and abbreviations cover the symbols and terms used | All | a |
| 6 | Material notes and spec cross-references match the specification and approved material list | All | a |
| 7 | Notes cite superseded codes or editions (for example BS 8110 under the DBC) | Structural | a |
| 8 | Required approval stamps and signatures present | All | a |
| 9 | Structural design basis notes (loads, seismic and wind parameters, concrete grade, cover) match the DBC Part F basis | Structural | a |
| 10 | Facade and cladding material fire ratings in notes match the specification | Architectural, fire | a |
| 11 | Door, window and room schedules match plan counts | Architectural | b |
| 12 | Device counts (detectors, extinguishers, exit signs) match schedule and legend | Fire, MEP | b |
| 13 | Reinforcement schedule and bar marks consistent with sections | Structural | b |
| 14 | Same symbol means the same thing across sheets (fire-rated door symbol versus schedule) | All | b |
| 15 | Fire-rated wall and slab continuity, penetrations marked | Architectural, fire | b |
| 16 | Smoke and heat detector spacing and wall distance | Fire | c |
| 17 | Sprinkler head spacing and coverage | Fire | c |
| 18 | Travel distance, dead-end length, exit and stair widths | Architectural, fire | c |
| 19 | Accessibility geometry: ramp slope, clear widths, turning circles | Architectural | c |
| 20 | Parking count and bay dimensions against the development rules | Architectural | c |
| 21 | Slab thickness against span (tabulated minimum) | Structural | c |
| 22 | Deflection and punching shear of slabs and beams | Structural | d |
| 23 | Cable and breaker sizing, voltage drop | Electrical | d |
| 24 | Ventilation rates, duct sizing, energy compliance | HVAC | d |
| 25 | Water supply and drainage sizing | Plumbing | d |

Shares: (a) 10 of 25, 40 percent; (b) 5 of 25, 20 percent; (c) 6 of 25, 24 percent; (d) 4 of 25, 16 percent. These shares are my own classification of a typical checklist, not a measured distribution. Reviewers' own checklists would refine them.

Note on (a) and clause citation: checks 7 and 9 and 10 can cite a clause from the free government texts alone. Checks 16 to 25 mostly cite paid standards.

## 6. State of the art (question 4)

All figures are from the papers' own pages. I read abstracts or the paper's first page, not every table. Vendor claims are not used as evidence.

- **Text reading works, symbols and counts do not.** AECV-Bench (120 floor plans for counting, 192 document-QA pairs): OCR and text QA up to 0.95 accuracy; counting doors and windows often 0.40 to 0.55; spatial reasoning moderate. The authors conclude systems "function well as document assistants but lack robust drawing literacy" ([arXiv 2601.04819](https://arxiv.org/abs/2601.04819v1)).
- **Real construction drawings.** DrawingVQA (33 real "issued for construction" structural sets, 92 questions): Gemini-2.5-pro 71.7 percent against 94.9 percent for experienced professionals; 55.6 percent versus 93.3 percent on the expert-reasoning tier; text-only performance collapses, so the drawing matters. It is small, mostly multiple choice, and tested 2025-era models ([DrawingVQA, alphaXiv](https://www.alphaxiv.org/abs/2607.15418)).
- **Large-format sheets.** LED-BENCH (11 multimodal models, mechanical, architectural, transportation): best average 52.65 percent, and all models are worse when evidence is spread across the sheet ([arXiv 2610.19571](https://arxiv.org/pdf/2610.19571)). I did not find a number for dimension reading alone in any paper: UNVERIFIED that such a benchmark exists.
- **Agents over drawing sets.** AEC-Bench (196 instances, 9 task families, includes cross-sheet reasoning, open under Apache 2.0) finds tools and harness design improve results across foundation models ([arXiv 2603.29199](https://arxiv.org/abs/2603.29199)). Scores were not in the abstract I read. Candidate for our evaluation set, because the dataset and harness are open.
- **Use structured data where it exists.** LLM agents that read geometry and schedules from BIM, then call a rule engine (COMcheck) or retrieve rule text, are reported to be more rigorous than retrieval reasoning alone, though the evidence is case demonstrations with no accuracy numbers ([arXiv 2510.02634](https://arxiv.org/abs/2510.02634v1)). An LLM that writes code to check a Revit model is another approach, tested on two buildings ([Madireddy et al.](https://arxiv.org/abs/2506.20551v1)). Both are academic and small.
- **Vendor documentation limits.** Anthropic states that Claude's coordinate outputs are approximate, counts of many small objects may be imprecise, and very small images under 200 pixels may be misread ([vision docs](https://platform.claude.com/docs/en/build-with-claude/vision)). Each PDF page is processed as an image; dense pages with small font can fill the context before the page limit; at most 600 pages per request (100 when the context window is under 1M tokens) ([PDF docs](https://platform.claude.com/docs/en/build-with-claude/pdf-support)). The high-resolution tier tops out at a 2,576 px long edge and 4,784 visual tokens, so an A0 sheet is downscaled or must be tiled ([vision docs](https://platform.claude.com/docs/en/build-with-claude/vision)).
- **Best-performing approaches, in order of evidence.**
  - Native vector or model data (DWG, DXF, IFC, or vector PDF text and paths) read by code, with the model only interpreting results.
  - Deterministic calculators for anything numeric, with the model extracting inputs and a human confirming them.
  - OCR plus vision plus tiling for raster sheets, with the output validated.
  - Retrieval of clause text for citation, instead of model memory.
  - Mentioned in AECV-Bench's conclusions: domain-specific representations and tool-augmented, human-in-the-loop workflows.
- **Honest limits.** No published result supports checks 16 to 25 on raster PDFs at a precision a reviewer would accept. The hint gate in ADR-0008 (precision first) already assumes this. See `docs/decisions/0008-ai-assistant-integration-boundary.md`, D9.

## 7. Recommendation (question 5)

### 7.1 Phasing

| Phase | Offer | Why |
| --- | --- | --- |
| Demo | Class (a) document-hygiene hints only (checks 1 to 6, 8). Label every hint "general engineering practice, not a code citation" unless a clause is retrieved. No code-compliance claims | Text reading is the strongest capability (up to 0.95, AECV-Bench) and needs no licences |
| R1 | Class (a) with citation from the free government corpus (checks 7, 9, 10), then class (b) checks 11 to 15 only where the evaluation set passes the threshold. Prefer native data when the submitter also uploads DWG or IFC | Keeps within the ADR-0008 precision gate, uses only conditional-usable texts |
| R2 and later | Class (c) from native or vector data first (checks 16 to 21), citing licensed standards. Class (d) only as deterministic calculators fed by extracted, human-confirmed inputs (22 to 25). Never model arithmetic | Needs paid licences, plus geometry extraction that benchmarks show is unsolved on raster |

### 7.2 What to build first

1. **Clause corpus with citations.** Ingest the usable government texts only: DBC 2021, UAE FLSC, Al Sa'fat 2nd edition, OSHAD-SF, DEWA electrical, TDRA manual. Keep each clause with publisher, edition, article or clause number, page and a content hash. A hint may cite only a clause the retrieval returned from the current edition. Superseded texts are stored but flagged, so they can be used to detect "cites a superseded code" (check 7). This is the ADR-0008 grounding rule applied to codes.
2. **Fall back to a label.** If retrieval returns no clause, the hint says "general engineering practice, not a code citation". The UI never shows an unlabelled code statement.
3. **Evaluation set of planted defects.** Synthetic drawings only (ADR-0008 already requires this). Plant defects for each shipped check, with clean sheets. Include UAE conventions (Arabic text, UAE title blocks, mixed units). AEC-Bench's open dataset and harness are a starting point ([arXiv 2603.29199](https://arxiv.org/abs/2603.29199)).
4. **Per-check accuracy threshold before shipping.** Extend the D9 gate to a per-check table: precision at least the D9 value, false hints per clean sheet at most 0.25, and a check that misses its threshold stays off. The benchmark gaps in section 6 say that checks 16 to 25 will fail on raster PDFs today.
5. **Version tracking.** Record the edition for each citation and re-run the evaluation when an authority publishes a new edition.

### 7.3 What the owner must buy or license

- **Written permission** from Dubai Municipality, Civil Defence (Ministry of Interior), DMT Abu Dhabi, ADPHC, DEWA and TDRA to store their free texts in a retrieval index and quote clauses in the product. No published price; expected to be a letter.
- **AI-use licences** for NFPA, ACI, ASCE, BSI and IET, ICC and ASHRAE, requested in writing. Published prices exist only for single copies: NFPA 72 about US$154 to 218 and ACI 318-19 about US$278 to 309 ([ICC store](https://shop.iccsafe.org/aci-318-19-building-code-requirements-for-structural-concrete-and-commentary.html)). A single copy does not carry AI or SaaS rights, so these prices are a floor and not a quote. No AI licence price was found for any of them. Estimate, not published: expect enterprise licences priced per audience, from tens to hundreds of thousands of US dollars a year across the set. Treat as a budgeting guess until quotes arrive.
- **Counsel review** of the retrieval and quotation of government texts under UAE law, since there is no AI or text-and-data-mining exception ([Chambers 2026](https://chambers.com/practice-guides/guides/ai-intellectual-property-2026/uae/law-and-practice)).
- **Model cost.** The cost model is already in ADR-0008 (budget per tenant); it is unaffected by this research.

### 7.4 Effort (estimate, not published)

- Corpus ingestion for the usable government texts: a few weeks for one engineer, mostly clause segmentation and checking.
- Evaluation set with planted defects for class (a) and (b): several weeks, and domain engineers are needed to author and review defects.
- Class (c) geometry extraction from native data: months, and it depends on which CAD formats clients submit.

## 8. Items that change the design

- **The DBC clause text is not verified.** I could not read the DBC itself, only the DDA's summary. Before the corpus is built, someone must open the PDF in a browser and confirm Parts F and H.
- **The FLSC edition is not verified.** Which edition is current, and whether Abu Dhabi applies it unchanged, decides the corpus.
- **The paid standards' AI terms are not verified.** Nothing was read from NFPA, ACI, ASCE or IET terms.
- **The `reviewHints` categories in ADR-0008 (D1)** have no "code reference" category. If code-cited hints are added, they need a citation field (publisher, edition, clause, retrieved text hash) in the hint schema, and the citation must be validated against the corpus, not produced by the model. This is for the leader to decide.

## 9. Pages to verify in a real browser

Cloud fetches failed or returned the wrong content for these:

- [DBC 2021 PDF on dm.gov.ae](https://dm.gov.ae/wp-content/uploads/2021/12/Dubai%20Building%20Code_English_2021%20Edition_compressed.pdf): returns an HTML page, not the PDF. Read Parts F, H and A, and the copyright page.
- [DBC 2021 PDF on u.ae](https://u.ae/-/media/Documents-2023/Dubai-Building-Code_English_2021-Edition_compressed-(1).pdf): 404 from cloud.
- [UAE FLSC page on u.ae](https://u.ae/en/information-and-services/justice-safety-and-the-law/building-safety): 404 from cloud. Find the official FLSC PDF and its edition.
- [DM terms and conditions](https://www.dm.gov.ae/website-policies/terms-and-conditions/): readable but silent on reuse. Ask DM for the policy on machine reuse.
- [DEWA circulars](https://dewa.gov.ae/en/builder/useful-tools/dewa-circulars) and the [DEWA electrical PDF](https://dewa.gov.ae/-/media/DEWA_Regulations_for_Electrical_Installations_2017_Edition.ashx): 403. Check edition, water regulations and copyright notice.
- [Estidama Pearl page on DMT](https://pages.dmt.gov.ae/en/Urban-Planning/The-Pearl-Rating-System-for-Estidama): 404 from cloud. Find the official PBRS file and the mandate wording.
- [ADPHC legislation page](https://adphc.gov.ae/en/Legislation): not read. OSHAD-SF download and current version.
- [NFPA free access](https://www.nfpa.org/for-professionals/codes-and-standards/list-of-codes-and-standards/free-access) and the terms link on [codesonline.nfpa.org](https://codesonline.nfpa.org/help): the terms text was not retrieved. Check the AI and scraping clauses.
- [ACI terms of use](https://www.concrete.org): not retrieved. Check the AI and reuse clauses and the price of 318 PLUS.
- DMT Abu Dhabi building-code download page (ADIBC and any newer code), the SEWA site, the TDRA manual, and the Ajman, Umm Al Quwain and Fujairah municipality sites: not reached.
- [LED-BENCH](https://arxiv.org/abs/2610.19571) and [AEC-Bench](https://arxiv.org/abs/2603.29199): read abstracts only. Read the result tables before quoting per-model numbers.
