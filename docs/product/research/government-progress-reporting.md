# Government progress-reporting research

Research date: 2026-12-07. Purpose: find what UAE authorities actually require as construction progress reporting, so the product's "government format" report (L-025) is built on verified fields. The owner supplied no template.

Reading guide:

- Status labels: OFFICIAL (official-domain text read), OFFICIAL (announcement) (an official news release, not the legal text), SECONDARY ONLY (law firm, press, aggregator), NOT FOUND.
- Government PDFs and forms are linked, not copied. Field lists are summarised.
- Quotes from summarising fetch tools, OCR and Arabic PDF extraction can contain small errors and need a browser spot-check before they go into a rule pack (ADR-0006). English legislation texts are translations; Arabic prevails.
- The main finding: no UAE authority publishes a single "progress report" template. What exists is a set of event-driven certificates, reports and checklists. Only Dubai Municipality (every two weeks) and Ras Al Khaimah (monthly) set a recurring consultant or contractor report, and neither publishes the form fields. The Dubai Land Department technical report and the Abu Dhabi engineering reports are the closest regulated "progress" outputs and both are issued by approved parties, not by developers.
- Accident and safety timers are in `regulatory-verifications.md` (item 2), not repeated here.

## Summary

| Authority | Applies to | Who submits | Frequency | Format | Portal | Status |
| --- | --- | --- | --- | --- | --- | --- |
| Dubai Land Department and RERA | Dubai off-plan projects | Developer requests; RERA technical auditor or approved consultant certifies | On request; valid 3 months | E-technical report (template unpublished) | Oqood developers portal | Official; template NOT FOUND; completion-percentage guide NOT FOUND |
| Dubai Municipality | Projects licensed by DM | Consultant (periodic), contractor and consultant (stages) | At least every 2 weeks, plus events | Electronic form (fields unpublished) | Dubai BPS | Official; form fields NOT FOUND |
| Dubai Development Authority | DDA projects | Contractor and consultant project managers | Event-driven | Fillable PDF forms, listed in full | DDA Zoning e-Services | Official; no periodic report found |
| Trakhees | Trakhees jurisdiction | Consultant, contractor or owner | Event-driven; weekly safety inspection | PDF uploads | online.trakhees.ae | Official (OCR); no periodic report found |
| Federal (MoEI) | Federal projects | Not found | Not found | Not found | Tender eService only | NOT FOUND |
| Abu Dhabi DMT and ADREC | Off-plan projects; all building projects (Circular 9) | Approved engineering office; consultant and contractor jointly | Event-driven; per phase | Certified technical report (template unpublished) | Unified Permitting System; ADREC portal NOT FOUND | Official; Circular 9 text NOT FOUND |
| Sharjah RERD | Registered development projects | Developer; licensed engineering consultant | "Regular" (interval not found) | Not found | Not found | SECONDARY ONLY |
| Ras Al Khaimah | Off-plan developments | Contractor prepares, consultant approves, developer provides | Monthly | Not found | Not found | Official text (machine translation); Law 10 of 2026 SECONDARY ONLY |
| Ajman, Umm Al Quwain, Fujairah | Escrow regimes | Not found | Not found | Not found | Ajman registration e-service only | Progress duty NOT FOUND |

## 1. Dubai Land Department and RERA (Dubai off-plan projects)

Status: OFFICIAL texts read for the laws, the e-service pages and the FAQ. The official technical-report template is not public.

1. **Legal basis.**
   - Law No. 8 of 2007 on escrow accounts for real estate development (issued 6 May 2007). No standalone executive regulation was found.
   - Law No. 13 of 2008 (interim real property register), with Art. 11 replaced by Law No. 19 of 2017 (issued 18 Oct 2017).
   - Executive Council Resolution No. 6 of 2010, Art. 17(1): completion percentage confirmed by a technical report from a RERA-approved consultant.
   - Executive Council Resolution No. 25 of 2009 (fees and fines).
   - Administrative Resolution No. 12 of 2022 (issued 27 Apr 2022): percentages calculated under RERA's "Guide for Calculating the Percentages of Completion of Real Property Units by Real Property Developers" bind purchasers and developers. The guide itself is not located.
2. **Applies to.** Developers selling units off-plan in Dubai who take payments from purchasers or financiers (Law 8 of 2007, Art. 3). The technical report is also a precondition for several escrow e-services.
3. **Who prepares, signs and submits.** The developer applies. A RERA technical auditor, or a consultant approved by RERA, inspects the site and certifies. DLD or RERA approves and issues the "e-technical report". The trustee bank's engineer separately verifies milestones before disbursement. Consultants who knowingly certify fraudulent reports face jail and a fine of at least AED 100,000 (Law 8 of 2007, Art. 16(6)).
4. **Frequency or trigger.** On request, with a validity of 3 months from the last report by default (the mortgage-deposit service says 4 months). RERA also reviews projects periodically and makes the developer pay for a new report once the last one has expired. A fresh report is needed for escrow activation, profit withdrawal, expense-cap change, bank-guarantee cancellation, mortgage deposit and at 100% completion. Service time 4 business days.
5. **Mandatory content.** The report template and field list are not published. What is known: the report states the percentage of completion and the expected completion date, with a statement of completed works from an on-site inspection (Res. 6/2010 Art. 17). Developer inputs per the service page: construction works agenda, financial report, report of the actual percentage of completion, and at completion the planning-authority completion certificate plus civil defence. Public project-status labels (Mashrooi): project number, area, units, registered, started, completion, location, remarks, comments, updated on, inspection details, inspection photos, developer, escrow bank. Open-data fields include `percent_completed`, `project_start_date`, `project_end_date`, `completion_date`, `project_status`, `escrow_agent_name`.
6. **Format and portal.** E-technical report via the Oqood developers portal, paid through Noqodi wallet. Service page: <https://dubailand.gov.ae/en/eservices/request-for-the-projects-technical-report/>. Public lookup: <https://dubailand.gov.ae/en/eservices/real-estate-project-status-landing/real-estate-project-status/>. No public submission API was identified.
7. **Deadlines and penalties.**
   - Fee AED 15,000 plus AED 10 knowledge and AED 10 innovation fees. (The "AED 15,070" in the spec draft was not found.)
   - Res. 25 of 2009 fines: AED 500,000 for failing to open or fund an escrow account or to start construction within 6 months; AED 100,000 for escrow-agent breaches.
   - Thresholds: 20% completion for escrow activation with a bank guarantee; a 30% financial-security option at registration; 10% contractor performance bond; default-remedy bands above 80% and from 60% to 80% (Law 19 of 2017).
8. **Sources and quotes** (accessed 2026-12-07).
   - <https://dubailand.gov.ae/en/eservices/request-for-the-projects-technical-report/>: "AED 15,000"; "Expected Completion Time 4 Business Days".
   - Res. 6/2010 Art. 17(1) on DLP: "confirmed by a technical report issued by a consultant approved by RERA". <https://dlp.dubai.gov.ae/Legislation%20Reference/2010/Executive%20Council%20Resolution%20No.%20(6)%20of%202010%20Approving%20the%20Implementing%20Bylaw%20of%20Law%20No.%20(13)%20of%202008.html>
   - Admin. Res. 12 of 2022, Art. 2: percentages "will be binding on the purchasers and developers". <https://dlp.dubai.gov.ae/Legislation%20Reference/2022/Administrative%20Resolution%20No.%20(12)%20of%202022%20Approving%20the%20Guide%20for%20Calculating%20the%20Percentages.html> (re-read in the browser; Art. 1 says the guide is "published on the DLD website").
   - Law 8 of 2007 on DLP: <https://dlp.dubai.gov.ae/Legislation%20Reference/2007/Law%20No.%20(8)%20of%202007%20Concerning%20Escrow%20Accounts%20for%20Real%20Estate%20Development%20in%20the%20Emirate%20of%20Dubai.html>.

### 1.1 The 5% escrow retention (Law 8 of 2007, Art. 14)

- Correction to spec 03: the retention starts when the developer obtains the completion certificate and is released one year from the registration of units in the purchasers' names, not one year after completion. The DLD FAQ paraphrases it loosely; the law controls.
- Operation: 5% of net collections is held in a "project completion escrow account". Release is requested through the Oqood e-service "Receive a payment from the project's Escrow Account" (3 business days, no fee). It needs project status "completed" and a no-objection certificate from the Jointly Owned Property management, and a financing-bank NOC if the land is mortgaged.
- Source: <https://dubailand.gov.ae/en/eservices/request-to-receive-a-payment-from-the-projects-escrow-account>.

### 1.2 Escrow disbursement milestones

- Disbursement follows the major construction stages in the developer and trustee agreement. The developer's project manager notifies the trustee; the trustee's engineer visits and verifies.
- Not public: the trustee engineer's milestone certificate and the agreement template.
- The project registration form (<https://dubailand.gov.ae/media/0c0povki/project_registration_form.docx>) lists the financial-security options, development agreement, land mortgage flag, contractor performance bond, three contacts, pledge and stamp.

## 2. Dubai Municipality (DM)

Status: OFFICIAL. The circulars were read on DM's own media host (`dmpmedia.dm.gov.ae`) because the `www.dm.gov.ae/wp-content` paths redirect to the home page. Confirm in a browser that the www paths show the same text.

1. **Legal basis.**
   - Circular 11-6-1 of 2021 (23 Aug 2021), periodical inspection of building sites.
   - Circular 11-3-1 of 2021, site reviewing file.
   - Law No. 14 of 2025 on engineering consultancy (issued 18 Sep 2025, Gazette No. 741 of 7 Oct 2025). Art. 17 item 22 makes continuous supervision a duty. In force six months after publication (about April 2026, our arithmetic).
   - Administrative Resolution No. 275 of 2024 (replacing engineering firms and completion certificates).
   - Decree No. 19 of 2025 on safety in construction work (issued 7 Apr 2025, Gazette No. 715 of 3 May 2025), which applies emirate-wide including free zones and special development zones.
2. **Applies to.** "All projects which are under construction that are licensed by Dubai Municipality" (Circular 11-6-1).
3. **Who.** The consulting office prepares and submits the periodic reports, through registered engineers assigned to supervise. The contractor enters work-stage reports; the consultant verifies them and directs the contractor. The consultant submits the work-halt report. For completion the contractor and consultant jointly request the final inspection, and the contractor signs the completion application stating the engineering firm's consent (Res. 275 Art. 9). Signature and stamp rules: not published.
4. **Frequency or trigger.** At least one report every two weeks, from permit issue to the completion certificate. Event reports when no work starts within six months of the licence, and when works halt for more than three consecutive months. Stage inspections before casting and for shoring and foundations.
5. **Mandatory content.** The periodic report form field list is not published. The site reviewing file has 12 items: building permits; demarcation certificates; the periodic inspection reports record; pre-casting review record; subcontractor record; thermal insulation record; soil-bearing confirmation letter; pile inspection record; concrete inspection results; electric heater certificates; contractor undertakings; other documents. A separate site reviewing and approvals file holds approved layouts, block register with conformity certificates, ready-mix delivery records and equipment and crane safety certificates.
6. **Format and portal.** Electronic through the Dubai Building Permit System (Dubai BPS), <https://dubaibps.dm.gov.ae/>. Whether the 2021 name still applies unchanged in 2026 is not confirmed. Filing is manual in R1.
7. **Deadlines and penalties.** Two-week cycle. The circular says the consultant and contractor bear responsibility for not using the system, and report accuracy feeds contractor and consultant evaluation. Penalty amounts: not found. Decree 19 of 2025 Art. 7 sets penalties by decision of the Executive Council Chairman. Accident reporting is covered in `regulatory-verifications.md` item 2.
8. **Sources.**
   - <https://dmpmedia.dm.gov.ae/uploads/2024/11/11-6-1-The-periodical-inspection-and-reviewing-of-the-building-sites.pdf>: "at least, one report every two weeks"; "through Dubai Building Permit System (Dubai BPS)".
   - <https://dmpmedia.dm.gov.ae/uploads/2024/11/11-3-1-Site-reviewing-file.pdf>.
   - Res. 275 of 2024: <https://dlp.dubai.gov.ae/Legislation%20Reference/2024/Administrative%20Resolution%20No.%20(275)%20of%202024%20Replacing%20Engineering%20Firms%20and%20Contracting%20Companies.html>.
   - The circular's English is an official technical translation; Arabic prevails and the Arabic original was not located.

Spec 03 corrections: the draft line about an "initial site report with photos for new proposals in Dubai and Old Deira" was not found in the circulars and should be dropped or re-sourced.

## 3. Dubai Development Authority (DDA)

Status: OFFICIAL (DDA circulars, forms and service pages). No periodic progress report was found.

1. **Legal basis.** DDA circulars: No. 636 of 17 Oct 2025 (accident notification), No. 611 of 9 Jan 2025 (safety standards, monthly risk plan review), No. 629 of 6 Aug 2025 (formwork and masonry support). Which statute creates the inspection duty was not found. Decree 19 of 2025 also applies in DDA areas.
2. **Applies to.** "All DDA projects" for accidents; completion and structural inspection apply to projects under DDA permits.
3. **Who.** Contractor and consultant project managers sign accident forms, the site compliance folder and the structural inspection request. The contractor requests completion; the consultant issues a compliance certificate.
4. **Frequency or trigger.** Event-driven: accident (report within 1 working day, investigation within 5 working days), each structural member before casting (cast within one week of approval), completion request. The risk mitigation plan is reviewed monthly. Circular 629 asks for daily visual and weekly comprehensive formwork inspections.
5. **Mandatory content.**
   - Site Accident Report ZA-HSE-F-05: owner, plot, consultant, contractor, date and time; type of accident; exact location; damage; description with attachments; persons injured or deceased with passport details.
   - Investigation Report ZA-HSE-F-06: project details; accident information; circumstances; injury details; injured person details; witnesses; immediate corrective actions; immediate and root causes; corrective action plan of up to 10 rows; attachments; dual signature.
   - Site Compliance Folder Checklist ZA-CC-T-05: 12 requirements, 5 mandatory (building permit, HSE plan and method statements, subcontractor log with trade licences, safety officer documents, material quality certificates).
   - Sub-Contractors' Log ZD-DC-F-76.
   - Completion prerequisites: structural completion inspection ZA-DC-F-74, final land demarcation ZA-MP-F-11, third-party survey report ZA-DC-F-99, approved drawings, plus eleven listed documents (Civil Defense certificate, traffic impact study, consultant compliance certificate, sewerage approval, owner NOC, CCTV approval and others).
6. **Format and portal.** DDA Zoning e-Services (<https://webzoning.dda.gov.ae/Zoning/Authentication/Login>, login page not opened). Accident reports go through "Connect With Us" or email. Forms are fillable PDFs; no upload API found.
7. **Deadlines and penalties.** 1 and 5 working days for accidents. Structural inspection fees AED 2,000 for late or holiday requests. Completion: 3 working days target; fees AED 7,500 pre-inspection, AED 10,000 from the fourth request, AED 5,000 per month for resubmission with undertaking. A missing mandatory compliance document brings a fine of unstated amount. Failing to report accidents brings "regulatory enforcement action".
8. **Sources.** Circular 636 <https://dda.gov.ae/-/media/A2371911433A46DF8D796EE42E1585F8.pdf> ("within 1 working day of the accident"; "within 5 working days of the accident"). Circular 611 <https://dda.gov.ae/-/media/DA293EE060C840678F14E5D1468A738C.pdf>. Circular 629 <https://dda.gov.ae/-/media/A949B4109D2746BFAE783C5BF08EEACB.pdf>. Forms: <https://dda.gov.ae/-/media/08F7CDAA0C4D44D0AFF3D4302F7B1B8C.pdf> (accident), <https://dda.gov.ae/-/media/1FC4C14F7D084AFBAC1B0F68D91B80CC.pdf> (investigation), <https://dda.gov.ae/-/media/F7CB1180DA7340DD9ECB044E3BA38451.pdf> (site compliance folder). Service pages under <https://dda.gov.ae/en/planning-development/construction/inspections-completions/>.

## 4. Trakhees (PCFC Civil Engineering Department)

Status: OFFICIAL PDFs, several image-based and read by OCR, so figures and quotes need a human re-check. No consultant periodic progress report was found.

1. **Legal basis.** Construction Safety Regulation CS-4.0 (Rev. 02, Nov 2018); Client Procedure CP-02 Rev. 05 (Aug 2024, completion certificate); Client Procedure CP-09 Rev. 01 (Apr 2026, accident notification). The enabling Dubai law or decree was not found in these documents. Decree 19 of 2025 reaches free zones.
2. **Applies to.** "All construction sites" in Trakhees jurisdictional areas (CP-09); new and modified facilities for completion (CP-02).
3. **Who.** The consultant, contractor or owner in charge can start a completion application; forms are typed, signed, stamped and uploaded as PDF. Consultant and contractor accredited engineers fill the Structural Inspection Record. The main contractor's safety advisor inspects weekly and reports in writing (CS-4.0).
4. **Frequency or trigger.** Structural inspection per element; weekly safety inspection; accident within 24 hours; completion on request; permit revalidation if works do not start within 9 months or are suspended for more than 6 months.
5. **Mandatory content.** Application for Completion Certificate CF02a: permit reference, party names and emails, and a checklist of 11 documents (permit copy, affection plan, final demarcation, accessibility drawings, Structural Inspection Record, developer NOC, Civil Defence certificate, as-built drawings with coordinates, green building approval and report, SIRA CCTV NOC), plus a consultant and contractor undertaking. Structural Inspection Record CF01b: party and accredited engineer details, permit reference, area and plot, then per inspection the Trakhees reference, element, date, "Proceed to concrete" yes or no, and engineer signature. Accident form CF09a content was not retrieved; attachments are police report or death certificate, hospital report, signed site accident report and photos.
6. **Format and portal.** online.trakhees.ae (login page not opened), PDF uploads. The ePermit information page returned 403.
7. **Deadlines and penalties.** Accident 24 hours. Completion target 3 working days, with a 12:00 noon cut-off. Fees from AED 500 for civil inspection and AED 1,200 for safety and MEP inspection (OCR figures). No completion certificate while a violation is open. Failure to report an accident is "a legal offence". Fine amounts: not found.
8. **Sources.** CP-09 <https://pcfc.ae/en/Service%20Documents/PCFC-TRK-CED-IC-CP-09%20Notification%20Procedure%20for%20Accident%20Investigation.pdf> ("within 24 hours to CED"). CP-02 <https://pcfc.ae/en/Service%20Documents/PCFC-TRK-CED-IC-CP-02,%20Client%20procedure%20for%20Completion%20(BCC)%20DEWA%20NOC.pdf>. CF02a <https://pcfc.ae/en/Service%20Documents/TRK-CED-IC-CF02a,%20Application%20for%20Completion%20Certificate.pdf>. CF01b <https://pcfc.ae/en/Service%20Documents/TRK-CED-IC-CF01b,%20Structural%20Inspection%20Record.pdf>.

## 5. Federal projects (Ministry of Energy and Infrastructure)

Status: NOT FOUND. No public progress-report standard, template, frequency or penalty was located for federal projects. The only related instrument is Cabinet Resolution No. 4 of 2019 on federal procurement (read through a summarising tool only, article wording unconfirmed), which governs federal procurement offices and not a contractor report. MoEI contract-administration forms exist but could not be opened. The product should offer a generic monthly developer profile and accept the client's own format as a tenant profile.

## 6. Abu Dhabi: DMT and ADREC

Status: OFFICIAL for Law 3 of 2015, Law 2 of 2025 and Decisions 24 and 165 of 2025 (Official Gazette). Circular 9 of 2026 is OFFICIAL (announcement) only: the WAM release was read in the browser, the circular text was not found. No official monthly or quarterly developer progress-report form exists in anything found.

1. **Legal basis.**
   - Law No. 3 of 2015 regulating the real estate sector (issued 10 June 2015), as amended by Law No. 2 of 2025 (issued 1 May 2025, Gazette of 31 May 2025, in force 90 days after publication). Implementing instruments come from the DMT Chairman. The Executive Regulations, which set how completion percentage is assessed, were not found.
   - Administrative Decision No. 24 of 2025 (issued 21 Nov 2025 by the DMT Chairman, Gazette issue 2 of 2026, 28 Feb 2026), on disbursement from the project escrow account before 20% completion. ADREC administers it.
   - Administrative Decision No. 165 of 2025 (issued 24 Nov 2025, same Gazette issue), on refunds for deregistered and resold units, with completion-stage bands.
   - UPPC/DMT Circular No. 9 of 2026 (announced 14 Oct 2026), on supervision consultant and contractor roles and certified technical reports.
2. **Applies to.** Off-plan projects in Abu Dhabi with a project escrow account (Law 3 of 2015, Art. 18). Projects that predate the law are exempt from Art. 18 if all approvals were issued and construction is at least 70% complete. Circular 9 applies to all new and ongoing building projects in the emirate (structural, architectural, MEP and other scopes the building control authority specifies). ADGM has its own regime and was not checked.
3. **Who prepares, signs and submits.**
   - Escrow trustee bank: quarterly statements and an annual audited report to the Department (Art. 21). This is financial, not construction, reporting.
   - Engineering office approved by ADREC: the technical report on estimated construction value and the report for early return of the guarantee (Decision 24).
   - ADREC's nominated consultant: the "Construction Progress Report" certifying 100% completion (annexed guarantee form).
   - Supervision consultant and contractor under Circular 9: a certified technical report dated and signed by both; the consultant submits it through the Unified Permitting System.
   - Municipality: the Real Estate Development Project Completion Certificate.
4. **Frequency or trigger.** Event-driven. Escrow withdrawals are barred until 20% of construction is complete unless a bank guarantee of at least 20% is given (Art. 19(3) as amended). The engineering report must be issued no more than 30 days before the application (Decision 24 Art. 5(1)(b)). The guarantee can be returned early at 60% actual completion if the escrow balance covers the remaining works, otherwise at 100% plus the completion certificate. Circular 9 reports are per construction phase. The 5% performance retention is released one year after the completion certificate (Art. 24).
5. **Mandatory content.** No official progress-report template. Decision 24 application: completion status of the developer's projects in and outside Abu Dhabi; payment plan; reconciliation of escrow deposits with registered off-plan payments; technical report from an approved engineering office with the estimated construction value; other documents ADREC asks for. The guarantee form carries reference and date, addressee, number and amount, project name, plot and area, developer name and registration number, bank details, validity until 100% completion certified by the Construction Progress Report, claim procedure, Abu Dhabi governing law and signature. Decision 165 refund deduction bands: not started for reasons beyond the developer's control, full refund; below 10%, 10%; 10% to 30%, 15%; 30% to 60%, 25%; 60% to 100%, 40%. Circular 9 (WAM announcement): executed works, inspection results, corrective actions, photographic evidence, both signatures.
6. **Format and portal.** Circular 9 reports go through the Unified Permitting System, and may replace phase-closure permits for designated project categories (the categories are not stated). The Decision 24 application channel, the ADREC forms (disclosure statement, refund request) and the escrow service portal were not found. adrec.gov.ae could not be read.
7. **Deadlines and penalties.** Law 2 of 2025: administrative fine up to AED 2,000,000, settlement at 75% within 60 days; unlicensed activity up to 6 months' imprisonment and a fine of AED 50,000 to 200,000. Delay fine for delivery more than six months late (amount not in the law). Circular 9: enforcement actions, fines and legal penalties, with joint liability of consultant and contractor; amounts not stated. Decision 165: ADREC notifies within 5 working days, trustee pays within 15 working days, developer refunds amounts held outside escrow within 30 days.
8. **Sources and quotes** (accessed 2026-12-07).
   - Law 3 of 2015, DMT-hosted English text: <https://pages.dmt.gov.ae/-/media/ADREC/Rules%20and%20Regulations/Rules%20and%20Regulations/English/Law%20No%203%20of%202015>. Art. 21(1): the trustee provides "periodic statements every three months".
   - Law 2 of 2025, Gazette issue 5 of 2025 (Arabic): <https://abudhabi.gov.ae/-/media/sites/adgov/gazettes/2025/ar/5th-edition-arabic-2025.ashx>. New Art. 19(3): no disbursement before 20% unless alternative bank guarantees of at least 20% are given.
   - Decisions 24 and 165 of 2025, Gazette issue 2 of 2026 (Arabic, bilingual guarantee form): <https://www.abudhabi.gov.ae/-/media/sites/adgov/gazettes/2026/ar/2nd-arabic-2026.ashx>. Decision 24 annex, official English: "Construction Progress Report" issued by the ADREC's nominated consultant.
   - DMT announcement of 27 Mar 2026: <https://www.dmt.gov.ae/en/Media-Centre/News/DMT-Issues-Regulatory-Decisions-to-Enhance-Transparency-and-Governance-in-Real-Estate-Sector>.
   - WAM, 14 Oct 2026, Circular 9 of 2026 (read in the browser): <https://www.wam.ae/en/article/c2qm3pn-uppc-issues-circular-streamline-construction>. It states the consultant submits the report "via the Unified Permitting System". The circular text itself is not found; Khaleej Times and a law firm report the same items (secondary).

Spec 03 corrections: Decision 24 of 2025 and the 20%, 60% and guarantee details move from UNVERIFIED to verified from the Gazette, with the 30-day report recency and the nominated-consultant Construction Progress Report added. The claim that withdrawals need the 20% "verified complete by approved engineering consultants" is not in the law, which defers to the missing Executive Regulations.

## 7. Sharjah (Real Estate Registration Department)

Status: SECONDARY ONLY for the instruments; official text not reached. Browser check of <https://www.shjrerd.gov.ae/reports/221> (3 pages, 15 entries, footer 2025) shows Executive Council Resolution No. 34 of 2018 on selling real estate units still listed with a download link, and no entry for Resolution 37 of 2024. That does not prove either way whether Resolution 37 repeals Resolution 34: the list may be stale. The download PDFs were not opened.

1. **Legal basis.** Executive Council Resolution No. 37 of 2024 on regulating real estate development projects (SECONDARY ONLY: Al Tamimi, BSA via Mondaq, STA, Sharjah24; exact issue date not found; whether it repeals Resolution 34 of 2018 not found). Prior regime: Executive Council Resolution No. 34 of 2018 on selling real estate units in Sharjah (SECONDARY ONLY: Al Tamimi, March 2019).
2. **Applies to.** Registered real estate development projects; the scope is not confirmed as off-plan only.
3. **Who.** The developer files regular progress reports, audited financial statements and engineering certifications; disbursements need progress certified by licensed engineering consultants (Mondaq summary). Under the 2018 regime, Sharjah Municipality or the RTA issue project status reports that set payment progress, and the developer supplies a technical report on completion percentage to release the 20% bank guarantee in parts.
4. **Frequency or trigger.** "Regular" reports with no interval found; escrow disbursement follows certified progress. The first instalment is capped at 20% unless agreed otherwise (2018).
5. **Mandatory content.** No official form. Summaries name a progress report, audited financial statements and engineering certification.
6. **Format and portal.** Not found. The developer portal needs a login and was not opened.
7. **Deadlines and penalties.** Fines, suspension or cancellation of registration, and the power to freeze escrow disbursement (Resolution 37). Repeat violations within one year double the penalty (2018). No amounts found.
8. **Sources.** <https://www.tamimi.com/news/sharjah-enacts-new-laws-and-resolutions-aimed-at-enhancing-the-real-estate-sector/>; <https://bsalaw.com/insight/sharjahs-real-estate-reform-a-new-era-for-property-investment/>; <https://www.tamimi.com/law-update/march-2019/articles/real-estate-development-in-the-emirate-of-sharjah/>; official list <https://www.shjrerd.gov.ae/reports/221>.

Spec 03 correction: Sharjah escrow in the strict sense is new with Resolution 37 of 2024; the 2018 regime used a 20% bank guarantee plus a project bank account. The "2026 new law" press item is not a new law: it cites Resolution 37 of 2024 as current.

## 8. Other northern emirates

Status: mostly SECONDARY ONLY. Only the Ras Al Khaimah law text was read from an official domain, and that is a machine translation.

- **Ras Al Khaimah.** Law No. 12 of 2023 (21 Aug 2023): the developer provides the Administration with monthly reports "prepared by the Contractor and approved by the Consultant" (Art. 20(A)(2)), covering workflow, completion phases and financial flow (summary wording). The Administration may appoint an engineering or accounting office to report at the developer's expense (Art. 20(B)). A technical report releases the 5% maintenance retention after one year (Art. 35). Thresholds in the law include 50% for mortgage, 60% for profit withdrawal and 80/60/40/30/20% remedy bands. Source: <https://mun.rak.ae/wp-content/uploads/2024/09/1-12-2023-LawNov-1.pdf>. A Law No. 10 of 2026 repealing it is reported (Al Tamimi, 5 Oct 2026, <https://www.tamimi.com/news/ras-al-khaimahs-new-real-estate-development-law-what-developers-need-to-know/>); whether the monthly report survives is not found. No form or portal was found.
- **Ajman.** Law No. 2 of 2020 on real estate development (official text not found). The registration e-service (<https://www.ajman.ae/en/servicecatalog/services/3223>) requires an escrow agreement, consultant and contractor agreements, a consultant declaration and a cash flow for completion stages. No recurring progress report found.
- **Umm Al Quwain.** Laws 3, 4 and 6 of 2023 on escrow and investor protection (SECONDARY ONLY: Gulf Business). No progress-report duty found.
- **Fujairah.** Law No. 4 of 2023 on development guarantee accounts (SECONDARY ONLY: Al Bayan, Lexis). No progress-report duty found.

## Template fields the product must support

This is the union of fields the official sources say must exist, or that are inputs or outputs of the official processes. None is an official template. Every item is data in a `ReportProfile` (rule-pack data, ADR-0006), nothing hard-coded. Where an authority's form is unpublished, its profile ships as `template_pending` and the product shows the "template pending" banner.

### Identity and parties

- Project name, plot number and area, authority project or registration number (DLD project number, ADREC or DMT registration number, permit or NOC reference).
- Developer name, licence and P.O. Box; master developer; escrow agent or trustee bank and account reference.
- Consultant and contractor names, licence numbers, and the approval reference of the certifying engineering office or RERA or ADREC approval.
- Names, positions, phones and emails of contacts; accredited engineers; subcontractor register with trade licence number and expiry.

### Progress and schedule

- Overall percentage of completion and unit-level percentage, with the calculation method as a swappable parameter (the RERA Guide under Administrative Resolution 12 of 2022 is not yet obtained).
- Statement of completed works from an on-site inspection: inspection date, results, photographs, corrective actions or non-conformance records.
- Work-stage progress per project stage, entered by the contractor, with consultant verification and directions (DM).
- Construction works agenda or programme with milestones; planned and actual start dates; expected completion and delivery dates; committed schedule (Abu Dhabi delay rule).
- Report period and cut-off date; frequency options: fixed interval (DM 14 days), monthly (RAK), per phase (Abu Dhabi Circular 9), per milestone or escrow disbursement, on authority request.
- Event reports: works not started within a set period (DM 6 months, DLD 6 months, Trakhees permit 9 months), works halted (DM 3 months, Trakhees 6 months), accident reports.
- Stage inspection requests with status and approval: pre-casting, shoring and foundations, structural completion, with the cast-within-one-week rule (DDA).
- "Red flag" status at recent milestones (DLD term, definition not found).

### Financial

- Estimated total cost of construction works, revised estimates, estimated cost of remaining works, and comparison with the escrow balance.
- Escrow receipts and payments for the period, balance at a date, reconciliation of deposits with registered off-plan payments.
- Payment plan linked to construction stages; marketing spend share of deposits.
- Financial report and audited statements as attachments.
- Retention tracking: 5% of net collections or of project value, the completion certificate date, the unit registration date (Dubai release clock), and the JOP no-objection certificate.
- Bank guarantee record: number, amount, bank, date, validity condition, top-ups and partial calls, custodian. Contractor performance bond (10%).

### Thresholds as rule-pack parameters, each with source and effective date

- 20% (escrow activation in Dubai; withdrawal threshold in Abu Dhabi; minimum guarantee), 30% (Dubai financial-security option), 50% and 60% (RAK mortgage and profit withdrawal), 60% (Abu Dhabi early guarantee return), 70% (Abu Dhabi legacy exemption), 80% and 60% (default-remedy bands), 100% plus completion certificate.
- Report validity: 3 months (Dubai default), 4 months (mortgage deposit), 30 days (Abu Dhabi Decision 24).
- Refund deduction bands (Abu Dhabi Decision 165): below 10%, 10 to 30%, 30 to 60%, 60 to 100%.
- Timing parameters: DM 14 days, DDA 1 and 5 working days, Trakhees 24 hours and 3 working days with the 12:00 cut-off.

### Signatories and evidence

- Prepared-by and approved-by signers: contractor prepares and consultant approves (RAK); consultant and contractor both sign (Abu Dhabi Circular 9, DDA forms); registered supervising engineer (DM); RERA-approved consultant (DLD).
- Signature tier and certificate evidence per ADR-0005 and `regulatory-verifications.md` item 5; company stamp; both-party signature block.
- Completion certificate reference, issuing authority and date; Civil Defence completion certificate; as-built drawings with coordinates (Trakhees).
- Checklists with attachment slots: DM site reviewing file (12 items) and approvals file; DDA site compliance folder (12 items, 5 mandatory); Trakhees completion checklist (11 items).

### Output

- Bilingual PDF and an evidence pack with attachments. No authority publishes an upload format or API for any of these, so filing is manual in R1: the product prepares the pack and the user files it in Dubai BPS, Oqood, DDA Zoning e-Services, online.trakhees.ae or the Unified Permitting System.

Profile keys to reserve: `dxb.dld.escrow_consultant_certificate`, `dxb.dm.periodic_inspection` (template pending), `dxb.dda.safety_and_completion`, `dxb.trk.completion_pack`, `auh.dmt.certified_technical_report` (template pending), `auh.adrec.escrow_technical_report`, `shj.rerd.escrow_progress` (template pending), `rak.rera.monthly_progress`, `generic.developer_monthly`.

## What we still don't know

Each item names the source or fact skipped and the reason.

### Needs a real browser or the owner

- RERA "Guide for Calculating the Percentages of Completion of Real Property Units by Real Property Developers", cited as published on the DLD website. Not located by search; the DLD pages that might host it (`/en/about-dubai-land-department/license-circulars` and `/survey-guide`) return HTTP 500, including in the owner's browser on 2026-12-07. This is the most important missing document for the product's percentage-complete method.
- `https://www.adrec.gov.ae/en` (robots and TLS failure in cloud fetches) and `https://www.dmt.gov.ae/adrec/en` (JavaScript shell). Needed for ADREC forms, the escrow withdrawal service and any progress-report template.
- Circular 9 of 2026 itself: the WAM release was read, the circular text, effective date, designated project categories and Unified Permitting System URL were not found.
- `https://www.wam.ae/en/article/bzgq9oq-dmt-issues-regulatory-decisions-enhance-real` (JavaScript shell; content covered by the DMT page and the Gazette).
- `https://shjrerd.gov.ae` download PDFs of Resolution 34 of 2018 (not opened), the developer portal (login), and the official text of Resolution 37 of 2024. `https://www.lexismiddleeast.com/law/Sharjah/ExecutiveCouncilDecision_37_2024/en` failed to load.
- `https://www.rak.ae/wps/portal/rak/legislative-committee/legislation-search/` (URL rejected) for the official text of RAK Law 10 of 2026.
- `https://trakhees.ae/en/ced/Pages/ePermit-service.aspx` (403, Cloudflare). `https://online.trakhees.ae/`, `https://webzoning.dda.gov.ae/Zoning/Authentication/Login`, Dubai BPS service screens and the Oqood portal are login-only and were not opened.
- MoEI contract-administration forms ("Contractor Change Request Submission", "Contract End Request Submission", "Contract Value Change Request") reset the connection on every request.
- `https://www.dm.gov.ae/wp-content/...` PDFs redirect to the home page. The DM circulars were read on `dmpmedia.dm.gov.ae`, DM's own media host. Treat the DM rows as unconfirmed until re-read on the www path in a browser.
- `https://uaelegislation.gov.ae` download links (403) for the Civil Transactions Law and Cabinet Resolution 4 of 2019.

### Not published or not found

- Official report templates and field lists: DLD technical report, DM periodic inspection report, Abu Dhabi Decision 24 technical report and "Construction Progress Report", Circular 9 certified technical report, Sharjah and Ras Al Khaimah progress reports, Trakhees accident form CF09a and completion checklists CF02b to CF02f.
- The trustee bank's milestone certificate and the developer and trustee agreement (Dubai); the definition of "red flag".
- Executive Regulations of Abu Dhabi Law 3 of 2015 (completion percentage method) and of Dubai Law 8 of 2007 (none found).
- Executive Council Resolution No. 38 of 2024 on bank guarantees (Abu Dhabi), recited but not read; Decree 19 of 2025's Safety Guide under Administrative Resolution 112 of 2026 (PDF text unreadable).
- Which statute creates the DDA inspection duty; the Trakhees enabling law; penalty amounts for missed reports at DM, DDA, Trakhees, Sharjah, Ras Al Khaimah, Ajman, Umm Al Quwain and Fujairah.
- Any federal (MoEI) progress-report standard.
- Any monthly or quarterly developer progress report to ADREC or DMT, and any recurring consultant stage certificate in Abu Dhabi.

### Secondary only, do not rely on

- Sharjah Resolution 37 of 2024 and Resolution 34 of 2018 contents and the repeal question; RAK Law 10 of 2026; Ajman Law 2 of 2020 and Law 1 of 2025; Umm Al Quwain Laws 3, 4 and 6 of 2023; Fujairah Law 4 of 2023; Circular 9 of 2026 details beyond the WAM release.
- Fetch-tool-only reads: Cabinet Resolution 4 of 2019, the DM online-system press releases, and the MoEI delays study.

### Not researched

- ADGM off-plan regulations, freezone-specific regimes other than DDA and Trakhees (for example DIFC beyond Decree 19 of 2025), and Estidama as a progress duty.
- Whether UAE PASS signatures count as Qualified for report signing.

### Method notes

- Seven research agents ran in parallel; their raw findings are not committed. Quotes taken through summarising tools are flagged above. No government PDF or form was committed (copyright).
- No page read contained instructions aimed at an agent.
