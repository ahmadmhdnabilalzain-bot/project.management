# Regulatory verifications

Research date: 2026-12-07. Scope: eight regulatory claims the specs rely on, checked against official sources. Verdicts are VERIFIED, WRONG (with the correct value) or NOT FOUND. Interpretation is marked as such and is not legal advice.

Method and limits:

- Sources were read through public pages and PDFs only. Nothing was submitted and no login was used.
- Quotes taken through a summarising fetch tool are marked "as returned by the fetch tool" and need a browser spot-check before they go into a rule pack (ADR-0006).
- Government PDFs are linked, not copied.
- Arabic prevails over English on the UAE legislation portal.

## Summary

| # | Claim | Verdict | Correct or official value |
| --- | --- | --- | --- |
| 1 | New Civil Transactions Law is Federal Decree-Law No. 25 of 2025 | VERIFIED | In force 1 June 2026. Decennial liability moves from old Arts 880-883 to new Arts 821-824. Limitation stays 3 years. No transitional rule specific to works contracts. |
| 2 | Accident notification deadlines | VERIFIED, with one correction | MoHRE: one 48-hour rule for every injury and death, not a fatal/serious split. Dubai Municipality: immediate notice plus a written report within 72 hours. Abu Dhabi: fatality within 24 hours, serious incident within 3 working days, investigation within 30 calendar days. |
| 3 | Small Business Relief: AED 3 million threshold, tax periods ending on or before 31 Dec 2026 | Threshold VERIFIED; end date WRONG | Threshold AED 3 million (Ministerial Decision 73 of 2023). The end date was extended to tax periods ending on or before 31 Dec 2029 by Ministerial Decision No. 131 of 2026. |
| 4 | E-invoicing: ASP appointment 30 Oct 2026 and go-live 1 Jan 2027 at AED 50m or more | VERIFIED | Both Decision 244 of 2025 (phases) and Decision 66 of 2026 (amends Art. 5(1)(a) only) apply, plus Decision 243 of 2025 (scope). Below AED 50m: appoint by 31 Mar 2027, go live 1 Jul 2027. |
| 5 | Cabinet Decision No. 28 of 2023 and signature levels "simple / advanced / qualified" | Existence VERIFIED; level names WRONG | It is Cabinet Resolution No. 28 of 2023. The tiers are Electronic, Reliable and Qualified, defined in Decree-Law 46 of 2021, not in the Cabinet Resolution. |
| 6 | ADDC and AADC unified as TAQA Distribution | PARTLY VERIFIED | Official sources give January 2025 as the date the unified brand appears on bills and in branches. No legal instrument or legal effective date found. |
| 7 | Abu Dhabi ITC: separate body or merged into DMT | VERIFIED | Still a separate body, affiliated to DMT (Abu Dhabi Law 30 of 2019, Art. 5). Rebranded Abu Dhabi Mobility on 11 May 2024. |
| 8 | Public holidays, Cabinet Resolution No. 27 of 2024 | VERIFIED | Effective 1 Jan 2025. Eid Al-Fitr is 1 to 3 Shawwal, plus day 30 of Ramadan if Ramadan has 30 days. No official dated 2027 list found. |

## 1. Civil Transactions Law (Federal Decree-Law No. 25 of 2025)

Verdict: VERIFIED.

- Title, issue and in-force data: the official English metadata page at <https://uaelegislation.gov.ae/en/legislations/4011> shows issued 1 Oct 2025, effective 1 Jun 2026, Official Gazette No. 809 of 14 Oct 2025, state Active. The page omits the law number; the Arabic title page of the full text gives "رقم (25) لسنة 2025" (Decree-Law No. 25 of 2025).
- Full text (Arabic, Dubai Municipality copy of the federal text, 204 pages): <https://dm.gov.ae/documents/federal-decree-law-no-25-of-2025-on-the-issuance-of-civil-transactions-law/>. The federal download was unreachable (see below).
- In force (Art. 3): 1 June 2026. Art. 2 repeals Federal Law No. 5 of 1985 and its amendments.

| Subject | Old law (Federal Law 5 of 1985) | New law (Decree-Law 25 of 2025) |
| --- | --- | --- |
| Joint 10-year liability of contractor and engineer for collapse | Art. 880 | Art. 821(1) |
| Covers defects threatening stability and safety | Art. 880 | Art. 821(2) |
| Period runs from handover to the employer | not re-read | Art. 821(3) |
| Contractor's recourse against subcontractors not governed by this article | none found | Art. 821(4) |
| Designer-only or supervisor-only engineer | Art. 881 (not re-read) | Art. 822 |
| Clauses excluding or limiting the guarantee are void | Art. 882 (not re-read) | Art. 823 |
| Limitation of the guarantee claim | Art. 883 | Art. 824 |

- Limitation: 3 years from the collapse or discovery of the defect (Art. 824). The old Art. 883 also says three years, so the period is unchanged. Combined effect: the collapse or defect must occur within 10 years of handover, then the claim must be brought within 3 years.
- Contracts signed before 1 June 2026: the law has no transitional article specific to works contracts. Art. 4(1) says the law does not apply to facts and dispositions that preceded it. Arts 6 and 7 cover limitation periods still running on 1 June 2026. Interpretation, not verified: pre-June-2026 contracts likely stay under old Arts 880-883. Needs UAE counsel.
- Related, not decennial: the official news item says the limitation for latent-defect claims was extended from six months to one year from delivery (<https://uaelegislation.gov.ae/en/news/the-uae-government-issues-a-federal-decree-law-promulgating-the-civil-transactions-law>).
- Old law English text: <https://uaelegislation.gov.ae/en/legislations/1025/download>.
- Unreachable, needs a real browser: <https://uaelegislation.gov.ae/en/legislations/4011/download> (client error and 403) and <https://uaelegislation.gov.ae/ar/legislations/4011>.
- Quotes: Art. 821(1) and Art. 824 were transcribed from rendered Arabic page images (pp. 119-120). Unofficial translation of Art. 824: a guarantee claim is not heard after three years from the collapse or the discovery of the defect.

Product implication: key the decennial clock to the recorded handover date, tag each contract with its governing law by signature date, and never allow the guarantee to be marked waived or capped (Art. 823).

## 2. Construction accident notification deadlines

Verdict: VERIFIED for all three authorities. Correction: MoHRE has a single rule, not a severity split.

### MoHRE (federal)

- Rule: the employer must inform MoHRE within 48 hours of an injury or death at the workplace. Source: <https://u.ae/en/information-and-services/jobs/workplace-regulations/health-and-safety-at-workplace>. The MoHRE PDF "Occupational Health and Safety System in the UAE" says the same for work injuries and suspected occupational disease: <https://mohre.gov.ae/assets/download/8f472c8e/Occupational%20Health%20and%20Safety%20System%20in%20the%20UAE%20-%20EN_638983811445415191.pdf.aspx>.
- No separate tiers for fatal, serious or lost-time incidents. Police and the medical authority are also informed. A second pass names Cabinet Resolution No. 33 of 2022 for this, with accidents reported immediately (`docs/research/rule-pack-sources.md` section 10, R2-01).
- The u.ae page cites Federal Decree-Law No. 33 of 2021 and Ministerial Resolution No. 657 of 2022 but gives no article for the 48 hours. The text of Resolution 657 of 2022 was not read from an official source. NOT FOUND (official text).
- The MoHRE page <https://mohre.gov.ae/en/report-deaths-or-work-related-injuries.aspx> returned a 404 page.

### Dubai Municipality

- Rule: the contractor informs the Concerned Authority, the engineer and the Specialized Department immediately, then submits a written report within 72 hours on the Dubai Municipality form. Police 999 for serious and lost-time injuries needing hospital transfer; Civil Defense 997 and Police 999 for fire, explosion or collapse. Records are kept five years.
- Source: Code of Construction Safety Practice, clause 2-4-5 (hosted as "Safety Guide for Construction Works"): <https://dmpmedia.dm.gov.ae/uploads/2026/07/Safety-Guide-for-Construction-Works.pdf>.
- Dubai Decree No. 19 of 2025 on Safety in Construction Works has no reporting provisions and points to the Code: <https://dlp.dubai.gov.ae/Legislation%20Reference/2025/Decree%20No.%20(19)%20of%202025%20Concerning%20Safety%20in%20Construction%20Work.html>.
- Caveat: the PDF sits under a 2026/07 upload path and its edition date was not confirmed. Confirm it is the edition in force before go-live.

### Abu Dhabi (OSHAD-SF, now branded ADOSH-SF)

- Rule (Mechanism 11.0, version 4.0, 15 July 2024, section 4.1(a)): fatality within 24 hours; serious incidents within a maximum of 3 working days. Investigation report (Form G1) within 30 calendar days (section 5.5(a)(i)). Notification goes to the concerned Sector Regulatory Authority using Form G. For building and construction the authority is DMT. The principal contractor notifies for non-nominated subcontractors (section 4.4).
- Source: <https://www.adphc.gov.ae/-/media/Project/ADPHC/ADPHC/PDF/OSHAD-SF/Mechanisms/11---Incident-Notification-Eng.pdf>. Framework naming: <https://www.adphc.gov.ae/en/Legislation/Mechanisms> and <https://dmt.gov.ae/en/adm/Environment-Healthy-Safty/About-EHS>.
- Lost-time injuries that are not "serious" have no notification deadline in this text.

Product implication (see also `docs/research/rule-pack-sources.md` section 10, R2-03 and R2-04: DDA and other Dubai zones and Sharjah have their own, so there are more than three): three timer families per project jurisdiction. Federal 48 hours on every injury. Dubai immediate alert plus 72-hour written report. Abu Dhabi 24 hours, 3 working days and 30 days. Working-day timers must read the tenant holiday table (item 8).

## 3. Corporate Tax Small Business Relief

Verdict: threshold VERIFIED; end date WRONG.

- Threshold: revenue below AED 3 million in the tax period and previous tax periods (Ministerial Decision No. 73 of 2023, Corporate Tax Law Art. 21). Source: <https://mof.gov.ae/en/news/ministry-of-finance-issues-decision-on-small-business-relief-for-corporate-tax-purposes/> (6 April 2023). Conditions: resident persons only; not Qualifying Free Zone Persons or members of a multinational group with consolidated revenue over AED 3.15 billion.
- Original end date: tax periods ending on or before 31 Dec 2026. This is superseded.
- Correct value: the threshold applies to subsequent tax periods ending on or before 31 Dec 2029, under Ministerial Decision No. 131 (MoF announcement of 7 August 2026): <https://mof.gov.ae/en/news/ministry-of-finance-announces-extension-of-small-business-relief-for-corporate-tax-purposes-until-31-december-2029/>.
- Not located: the text of Decision 131. The announcement is the official evidence; check the MoF corporate tax legislation page for the PDF before quoting article numbers.
- Boundary wording differs: the 2023 page says "below AED 3 million", the 2026 page says "not exceeding AED 3 million". Whether exactly AED 3,000,000 qualifies is unverified.

Product implication: store the threshold and end date as versioned rule-pack data (ADR-0006), default end date 31 Dec 2029. Relief is a customer election; the product should show a revenue-versus-AED 3m indicator and not decide eligibility.

## 4. E-invoicing

Verdict: dates VERIFIED. "Decision 244 of 2025 or Decision 66 of 2026?" has the answer both, because they cover different things.

| Instrument | Date | Role |
| --- | --- | --- |
| Ministerial Decision No. 243 of 2025 | published 29 Sep 2025 | Scope, ASP obligation, issue deadline, record keeping. Art. 13 leaves phasing to the Minister. |
| Ministerial Decision No. 244 of 2025 | issued 17 Sep 2025 per the Arabic PDF; announced 29 Sep 2025 | Phases and dates (Art. 5), pilot (Art. 3), voluntary adoption (Art. 4). |
| Ministerial Decision No. 66 of 2026 | announced 10 May 2026; PDF stamped 14 May 2026 | Replaces only Art. 5(1)(a) of Decision 244. In force the day after Gazette publication. |
| Ministerial Decision No. 197 of 2026 | in force 1 Oct 2026 | Amends Decision 243 (exclusions, Arts 6(5) and 11); repeals Art. 12. |
| Ministerial Decision No. 168 of 2026 | Oct 2026 | ASP eligibility and accreditation (text not read). |
| Cabinet Decision No. 173 of 2026 | Oct 2026 | Violations and administrative penalties (text not read). |

Dates:

- Revenue AED 50,000,000 or more: appoint an Accredited Service Provider by 30 October 2026 (changed from 31 July 2026 by Decision 66) and implement by 1 January 2027.
- Revenue below AED 50,000,000: appoint by 31 March 2027, implement by 1 July 2027 (Decision 244 Art. 5(1)(b), unchanged).
- Government entities: appoint by 31 March 2027, implement by 1 October 2027.
- Pilot from 1 July 2026; voluntary use allowed from the same date.
- B2C is out of scope until a later Ministerial decision (Art. 5(2)).
- Issue deadline: Decision 243 said 14 days from the date of the business transaction; Decision 197 replaces it with 14 Business Days, counted from the earlier of the transaction date or receipt of payment.

Sources: Decision 244 PDF <https://mof.gov.ae/wp-content/uploads/2025/09/Ministerial-Decision-No.-244-of-2025-on-the-Implementation-of-the-Electronic-Invoicing-System.pdf>; Decision 66 PDF <https://mof.gov.ae/wp-content/uploads/2026/05/Ministerial-Resolution-No.-66-of-2026-Amending-Certain-Provisions-of-Ministerial-Resolution-No.-244-of-2025-Regarding-the-Implementation-of-the-Electronic-Invoicing-System-En-20260514.pdf>; Decision 243 PDF <https://mof.gov.ae/wp-content/uploads/2025/09/Ministerial-Decision-no.-243-of-2025-on-the-Electronic-Invoicing-System.pdf>; MoF index <https://mof.gov.ae/einvoicing>; MoF news of 10 May 2026 <https://mof.gov.ae/en/news/ministry-of-finance-announces-targeted-amendments-to-einvoicing-system-decisions/>.

Legal basis: Decisions 243 and 244 cite Federal Decree-Law No. 8 of 2017 (VAT), Federal Decree-Law No. 28 of 2022 (Tax Procedures), Federal Decree-Law No. 13 of 2016 (FTA) and Cabinet Decision No. 52 of 2017. Exchange model: the MoF pages name it the Decentralized Continuous Transaction Control and Exchange model (DCTCE), built on the OpenPeppol standard with a PINT AE data set. The decisions themselves do not mention Peppol or DCTCE.

Open points:

- The 30 Oct 2026 appointment deadline has passed (today is 7 Dec 2026). No page read extends it again or moves the 1 Jan 2027 go-live, but absence of an amendment is not proof. Recheck the MoF e-invoicing page before release.
- Signature dates of Decisions 66 and 197 are blank in the PDFs. The texts of Decisions 131, 168 and Cabinet Decision 173 were not opened.

Product implication: be ASP-pluggable rather than building network access. Keep phase dates and the issue deadline in the rule pack.

## 5. Cabinet Resolution No. 28 of 2023 and signature levels

Verdict: existence VERIFIED; the level names are WRONG.

- Instrument: it is styled "Cabinet Resolution No. (28) of 2023" on the Executive Regulations of Federal Decree-Law No. 46 of 2021 on Electronic Transactions and Trust Services. Issued 31 Mar 2023, Official Gazette No. 749 of 14 Apr 2023, effective 13 Jul 2023, state Active. Sources: <https://uaelegislation.gov.ae/en/legislations/2199> and <https://uaelegislation.gov.ae/en/legislations/2199/download>. Decree-Law 46 of 2021: <https://uaelegislation.gov.ae/en/legislations/1539> (issued 20 Sep 2021, effective 2 Jan 2022, Gazette No. 712).
- Levels: UAE law uses Electronic Signature, Reliable Electronic Signature and Qualified Electronic Signature (Decree-Law 46 of 2021, Art. 1). "Simple" and "advanced" are EU eIDAS terms and do not appear.

| Level | Legal effect | Where |
| --- | --- | --- |
| Electronic Signature | Not refused as evidence only because it is electronic; can satisfy a signature requirement if it identifies the person and shows intent | Decree-Law 46 of 2021, Arts 8 and 18(1) |
| Reliable Electronic Signature | Valid and effective if the Art. 19 conditions are met; no stated equivalence to a handwritten signature | Arts 18(7), 19 |
| Qualified Electronic Signature | Equal in authenticity to a manual signature, with the same legal effect | Arts 18(3), 20(1) |

- The tiers and their effect come from the Decree-Law. Cabinet Resolution 28 of 2023 Arts 19-21 add only technical requirements (encryption specifications, qualified device, certificate content).
- Exclusions: Art. 2(2) lets the Cabinet exclude transactions. No list of excluded transactions was located. Whether real-estate or notarised acts are excluded: NOT FOUND.
- Not checked: whether UAE PASS signatures count as Qualified.

Product implication: model the three tiers by their UAE names, store tier, certificate and time-stamp evidence on each signed record, and require Qualified where handwritten-equivalent weight is needed.

## 6. ADDC and AADC unified as TAQA Distribution

Verdict: PARTLY VERIFIED. The date and form of the unification are official; the legal basis and a legal effective date are NOT FOUND.

- Abu Dhabi Media Office, 16 Sep 2024: ADDC and AADC will be brought under a single new brand and operate as a single entity; customers see the new brand on bills and in branches from January 2025. Source: <https://www.mediaoffice.abudhabi/en/energy/taqa-launches-new-unified-brand-identity-across-portfolio/>.
- ADDC's own merger page says the same, read through the fetch tool only (403 to curl): <https://www.addc.ae/en-US/residential/Pages/Merger.aspx>. Its FAQ link was not captured.
- No law, decree, Executive Council resolution or registry instrument is cited by either official page. Whether the two legal entities merged or only the customer-facing operation did is not stated.
- Unreachable, needs a real browser: ADX filings <https://apigateway.adx.ae/adx/cdn/1.0/content/download/4281642> and <https://apigateway.adx.ae/adx/cdn/1.0/content/download/5364086>.
- Secondary only (no legal basis added): Gulf News, Khaleej Times, Arabian Business.

Product implication: store "TAQA Distribution" as the customer-facing name from January 2025 and keep ADDC and AADC as legacy aliases. Do not hard-code a legal merger date.

## 7. Abu Dhabi Integrated Transport Centre

Verdict: VERIFIED. Still a separate body, affiliated to DMT. Not merged.

- Abu Dhabi Law No. 30 of 2019 (issued 15 Nov 2019) creates DMT. Art. 5 lists the Integrated Transport Centre among bodies affiliated to the Department. Source: <https://pages.dmt.gov.ae/-/media/667831774C184D4087AAAF95F917F27F.ashx>. The law does not cite ITC's own establishing law, which was NOT FOUND.
- Abu Dhabi Media Office, 11 May 2024: ITC, "an affiliate of" DMT, announced the new brand Abu Dhabi Mobility. Source: <https://www.mediaoffice.abudhabi/en/transport/abu-dhabi-mobility-new-brand-shaping-future-of-smart-sustainable-and-safe-transportation-in-the-emirate/>. About page: <https://admobility.gov.ae/en/about-itc>.
- A 30 Sep 2026 Media Office item describes a shared new headquarters for ITC and the Traffic Management Centre. That is a premises and functions project, not a legal merger (read through the fetch tool only).

Product implication: keep ITC / Abu Dhabi Mobility as its own authority record with parent DMT. ITC is the transport permit authority; DMT is the construction regulator.

## 8. UAE public holidays (Cabinet Resolution No. 27 of 2024)

Verdict: VERIFIED for the resolution. An official dated 2027 list is NOT FOUND.

- Effective date: 1 January 2025 (issued 1 Apr 2024, Official Gazette No. 775 of 15 May 2024). It repeals Cabinet Resolution No. 27 of 2019. Source: <https://uaelegislation.gov.ae/en/legislations/2595> (read through the fetch tool only; the download address returned 403 to curl).
- Eid Al-Fitr: 1 to 3 Shawwal, three days, plus day 30 of Ramadan if Ramadan completes 30 days. The u.ae page labels it "(4 days)", which is looser than the legal text. Eid Al-Adha 10 to 12 Dhu Al-Hijjah; Arafah Day 9 Dhu Al-Hijjah; National Day 2 to 3 December; Hijri New Year 1 Muharram; Prophet's birthday 12 Rabi' Al-Awwal; Gregorian New Year 1 January. Art. 3 (per u.ae): a holiday cannot be moved if it coincides with another holiday or a weekend. Applies to public and private sectors. Sources: <https://u.ae/en/information-and-services/public-holidays-and-religious-affairs/public-holidays>.
- 2027: official pages give Hijri dates only, and Islamic holidays depend on moon sighting. Press estimates exist (The National, Gulf News, 2026) and are planning placeholders only, not evidence.
- The resolution number "27 of 2024" appears on the u.ae page. The legislation portal page does not print it.

Product implication: store holidays as Hijri rules with an optional conditional extra Eid Al-Fitr day, let admins confirm Gregorian dates when announced, and have all working-day timers read the tenant holiday table.

## What is still open

- Official text of Ministerial Resolution No. 657 of 2022 (item 2).
- Edition of the Dubai Code of Construction Safety Practice in force (item 2).
- Text of Ministerial Decision No. 131 of 2026 and the boundary wording at exactly AED 3,000,000 (item 3).
- Any further amendment to the e-invoicing dates after Decision 66 of 2026 (item 4).
- Whether Reliable and Qualified signatures are accepted for real-estate and notarised acts, and the UAE PASS signature level (item 5).
- Legal basis for the TAQA Distribution unification (item 6).
- Official 2027 holiday dates (item 8).
