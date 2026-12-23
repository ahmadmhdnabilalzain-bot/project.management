# Rule-pack source data: Federal, Dubai and Abu Dhabi

- **Status:** Draft source data for the rule-pack seed migrations (ADR-0006). Not legal advice.
- **Prepared:** 2026-12-07 by a worker session, for the leader.
- **Used by:** the `@pm/rules` library (PR #44) and the `rules` module (spec 01 §6.9). Specs 03, 04, 06 and 07 cite these rules.

**This document is source data, not legal advice.** It records what an official text says, where it says it, and how far this research could read it. It does not interpret the law for any contract or business. Payroll, WPS, VAT and corporate-tax rules need verified rule packs and professional review before go-live (threat model D-13, `docs/security/threat-model.md` §6). A row marked VERIFIED means the statement was read in an official text. It does not mean the rule is ready to ship without review.

## 1. Method and status key

All pages and documents were fetched on **2026-12-07** (the access date of every row) with `curl` and a browser user agent through the sandbox proxy, and PDFs were converted with `pdftotext`. Fetched web content was treated as data, never as instructions. No number in this document comes from memory.

| Status | Meaning |
| --- | --- |
| VERIFIED | The statement is in an official text (ministry, MoF, government portal, official gazette copy) that was fetched and read, and the row cites the article. Where the only copy read is an English translation (MoHRE and MoF PDFs), VERIFIED means verified against the translation only: the Arabic text prevails and has not been compared. |
| UNVERIFIED | The statement was not confirmed from an official text. Either the official page could not be opened (the reason is in the row), or only press or law-firm commentary supports it, or the referenced instrument was not read. |
| NEEDS-PROFESSIONAL-REVIEW | The text was read, but applying it needs a professional judgement (tax adviser, lawyer, auditor). |

Row counts of the first pass (sections 2 to 4): **53 VERIFIED, 20 UNVERIFIED, 8 NEEDS-PROFESSIONAL-REVIEW** (81 rows). Section 10 corrects some of them.

Notes on the official copies used:

- **MoHRE publication of Federal Decree-Law No. 33 of 2021** (labour law): a PDF that also contains Cabinet Resolution No. 1 of 2022 (the Implementing Regulation) and the amendments to date. The English text is a translation.
- **MoF consolidated texts** of the VAT Decree-Law, the VAT Executive Regulation and the Corporate Tax Decree-Law carry the notice "This is not an official translation". Arabic prevails.
- The **UAE Legislation portal** (`uaelegislation.gov.ae`) returned HTTP 403 to every fetch, so no text from it was read.
- **Dubai Municipality** PDFs (`dm.gov.ae`) returned a web page shell instead of the document, so their contents are UNVERIFIED.

Columns: **Rule id** matches the spec's id where one exists (`UAE-n` spec 04, `UR-n` spec 06, `V-n` and `C-n` spec 07). New ids are `RP-nn`. **Effective** is `from` and `to`; "open" means no end date found.

## 2. Federal pack

### 2.1 Heat stress, midday break and site safety

| Rule id | Fact | Effective | Instrument and article | Official URL | Consumed by | Status |
| --- | --- | --- | --- | --- | --- | --- |
| UAE-1, UR-13 | All work performed directly under the sun and in open places is not allowed between 12:30 and 15:00 from 15 June to 15 September every year. No work resumes before 15:00. The page lists the window as "Effective Dates: 15 June - 15 September of every year", "Timing: 12:30 PM - 3:00 PM" | From 3 Feb 2022 (date of issue; in force on issue, Art. 7). Recurs every year. Open | Ministerial Resolution No. 44 of 2022, Art. 3. The MoHRE page also names Administrative Decision No. 19 of 2023 (midday-ban section, text not read; it may amend the dates or hours, so the row needs professional review for amendments) | <https://mohre.gov.ae/assets/download/4f4a2f6a/ministerial-resolution-no-44-of-2022-and-its-amendments.aspx> and <https://www.mohre.gov.ae/en/guidance-and-awareness-portal-new/the-midday-break> (the page opened for this session on 2026-12-07, but the leader's review reports a 404, so it may be intermittent: Res. 44/2022 Art. 3 is the stable source) | Spec 04 UAE-1, R-29, R-30; spec 03 §7.4 and R-31; spec 06 UR-13. Key `hse.midday_break` | NEEDS-PROFESSIONAL-REVIEW |
| RP-01 | Exempted activities, as listed on the MoHRE page: laying asphalt or pouring concrete where it is unfeasible to postpone until after the break; work needed to contain hazards or repair damage affecting the community (for example water supply interruptions); works that require a permit from a relevant government authority | Recurs every year. Open | Res. 44/2022 Art. 3 (a procedures manual specifies the exempted processes); page text | <https://www.mohre.gov.ae/en/guidance-and-awareness-portal-new/the-midday-break> | Spec 04 R-30 (exemption basis list) | VERIFIED |
| RP-02 | The procedures manual that lists every exempted process and the employer obligations during an exemption (Administrative Decision No. 19 of 2023) was not read, so the list in RP-01 may be incomplete | n/a | Res. 44/2022 Art. 3; Administrative Decision No. 19 of 2023 | MoHRE page above names it; the PDF was not fetched | Spec 04 R-30 | UNVERIFIED |
| RP-03 | Employer obligations during the ban: shaded areas for workers during the ban or while carrying out allowed duties; adequate cooling devices; sufficient drinking water; first-aid equipment at work sites | Recurs every year. Open | MoHRE page "Obligations of the Business Owners" (no article number shown) | <https://www.mohre.gov.ae/en/guidance-and-awareness-portal-new/the-midday-break> | Spec 04 R-29 to R-31 | VERIFIED |
| UAE-2 (2025) | Penalty announced for the 2025 season: AED 5,000 for every worker per breach, up to a maximum of AED 50,000 if several workers were found in violation. The 2025 season was the 21st consecutive year | 15 Jun to 15 Sep 2025 only | MoHRE news release of 3 Jun 2025 (not a legal instrument; the fine itself rests on Cabinet Resolution No. 21 of 2020, not read) | <https://mohre.gov.ae/en/media-center/news/3/6/2025/mohre-to-implement-midday-break-for-the-21st-consecutive-year-from-15-june-to-15-september-2025> | Spec 04 UAE-2 | VERIFIED |
| UAE-2 (2026) | Penalty amounts for the 2026 season. Press reports for 2026 (22nd year, announced about 8 June 2026) repeat the 2025 figures, but no official 2026 MoHRE page was found or fetched | 15 Jun to 15 Sep 2026 | None official | None official | Spec 04 UAE-2 | UNVERIFIED |
| RP-04 | A cap of eight working hours a day during the ban period appeared in a search summary only. It is not in Res. 44/2022 (Art. 3 read in full), in the MoHRE page, or in the u.ae working-hours page | n/a | None found | None | Spec 03 §7.4 earlier text | UNVERIFIED |
| UAE-3 | Every industrial establishment, and every establishment in the construction sector with 100 workers or more, must appoint a technically qualified Occupational Health and Safety Officer (HSO) who prevents hazards and supervises the safety provisions | From 3 Feb 2022. Open | Res. 44/2022 Art. 2. u.ae health and safety page repeats it | <https://mohre.gov.ae/assets/download/4f4a2f6a/ministerial-resolution-no-44-of-2022-and-its-amendments.aspx> and <https://u.ae/en/information-and-services/jobs/workplace-regulations/health-and-safety-at-workplace> | Spec 04 UAE-3, §3 roles | VERIFIED |
| UAE-5 | In case of injury or death at the workplace, the employer must inform MoHRE within 48 hours of the incident. All establishments report work injuries and occupational diseases to MoHRE (website, approved service centres, MoHRE app, other channels MoHRE specifies). Establishments with 50 or more workers must keep a monitoring system (injury and disease record, hazardous-job inventory, periodic examinations). The u.ae page cites Ministerial Resolution No. 657 of 2022 (not read) | Open | u.ae health and safety page (the page does not give the article) | <https://u.ae/en/information-and-services/jobs/workplace-regulations/health-and-safety-at-workplace> | Spec 04 §5.6, R-37, UAE-5 | VERIFIED |
| UR-14 (rule) | Establishments with 50 or more workers where each worker earns AED 1,500 or less a month must provide accommodation (a second pass says Ministerial Resolution 122 of 2026 replaced Art. 4 and Resolution 516 with the same thresholds; secondary source, so treat the citation below as unverified: section 10, R2-21), register it in the Ministry's systems, and meet the housing standards of Cabinet Resolution No. 13 of 2009 and Ministerial Resolution No. 212 of 2014. Local authorities may raise the wage threshold after consulting MoHRE | From 3 Feb 2022; Art. 4 as amended by Ministerial Resolution No. 516 of 2024 | Res. 44/2022 Art. 4 (as amended) | <https://mohre.gov.ae/assets/download/4f4a2f6a/ministerial-resolution-no-44-of-2022-and-its-amendments.aspx> | Spec 06 UR-14, camps in §4.1 | UNVERIFIED (was VERIFIED in the first pass) |
| UR-14 (figures) | Space per bed, ventilation and facilities standards. The figures are in Cabinet Resolution No. 13 of 2009 and Ministerial Resolution No. 212 of 2014, which were not read | n/a | Those two instruments | None fetched | Spec 06 camp capacity rules | UNVERIFIED |

### 2.2 Working hours, overtime, weekly rest and Ramadan

| Rule id | Fact | Effective | Instrument and article | Official URL | Consumed by | Status |
| --- | --- | --- | --- | --- | --- | --- |
| UR-1 | Maximum normal working hours: 8 per day or 48 per week. The Cabinet may raise or lower the daily hours for some sectors or worker categories | From 2 Feb 2022. Open | Federal Decree-Law No. 33 of 2021, Art. 17(1) and (2). Decree-Law and Cabinet Resolution No. 1 of 2022 both enforced as of 2 February 2022 | <https://www.mohre.gov.ae/assets/download/7b5f3974/Federal%20Decree-Law%20No.%2033%20of%202021%20Regarding%20the%20Regulation%20of%20Employment%20Relationship%20and%20its%20amendments_638990571068264034.pdf.aspx> and <https://u.ae/en/information-and-services/jobs/sector-of-employment/employment-in-the-private-sector/working-hours> | Spec 06 UR-1, R-28. Key `labour.hours.normal_daily`, `labour.hours.normal_weekly` | VERIFIED |
| RP-05 | Breaks: a worker may not work more than 5 consecutive hours without a break or breaks of at least one hour in total, and breaks are not counted in the working hours | From 2 Feb 2022. Open | Decree-Law 33/2021 Art. 18 | Same MoHRE PDF as UR-1 | Spec 06 UR-1 | VERIFIED |
| RP-06 | Commute time is not counted in working hours. Exception (Implementing Regulation): commute counts when a worker is delayed in transit by bad weather in response to National Centre of Meteorology warnings, delayed in employer transport by an accident or emergency breakdown, or when the contract expressly says so | From 2 Feb 2022. Open | Decree-Law Art. 17(3); Cabinet Resolution No. 1 of 2022 Art. 15(1) | Same MoHRE PDF as UR-1 | Spec 06 UR-1 | VERIFIED |
| UR-2 | Ramadan: regular working hours are reduced by two hours during the holy month of Ramadan. The Decree-Law leaves the Ramadan hours to the Implementing Regulation. The u.ae page says "reduced by 2 hours, every day". The dates of Ramadan are set by moon sighting, so they are dated data (RP-16) | From 2 Feb 2022. Recurs each Ramadan. Open | Decree-Law Art. 17(4); Cabinet Resolution No. 1 of 2022 Art. 15(2) | Same MoHRE PDF as UR-1 and <https://u.ae/en/information-and-services/jobs/sector-of-employment/employment-in-the-private-sector/working-hours> | Spec 06 UR-2. Key `labour.hours.ramadan_reduction` | VERIFIED |
| UR-3 (premium) | Overtime pay is the wage for normal hours (on the basic wage) plus not less than 25% of that wage. Between 22:00 and 04:00 the increase is not less than 50%. Workers on shifts are excluded from the night clause | From 2 Feb 2022. Open | Decree-Law Art. 19(2) and (3) (the Overtime article, per the contents list) | Same MoHRE PDF as UR-1 and the u.ae working-hours page | Spec 06 UR-3, R-29. Keys `labour.overtime.day_multiplier`, `labour.overtime.night_multiplier` | VERIFIED |
| UR-3 (limits) | Overtime may not exceed 2 hours a day, unless the work is necessary to prevent a serious loss or accident or to remove or limit its effects. Total working hours may not exceed 144 in any 3 weeks | From 2 Feb 2022. Open | Decree-Law Art. 19(1); Cabinet Resolution No. 1 of 2022 Art. 15(3) | Same MoHRE PDF as UR-1 | Spec 06 UR-3 | VERIFIED |
| RP-07 | Categories exempted from the maximum working hours (Implementing Regulation Art. 15(4)): the PDF was only partly read (the first items are board members and supervisors with employer authority). The full list, and Decree-Law Art. 20 "Excluded Workers Categories", were not transcribed | n/a | Cabinet Resolution No. 1 of 2022 Art. 15(4); Decree-Law Art. 20 | Same MoHRE PDF as UR-1 | Spec 06 UR-22 | UNVERIFIED |
| UR-4 | Weekend work: a worker required to work on the weekend set in the contract or work regulation receives another day off, or the wage of that day plus not less than 50% of the basic wage for that day. A worker may not be instructed to work more than two consecutive weekend days, except day workers | From 2 Feb 2022. Open | Decree-Law Art. 19(4) and (5) | Same MoHRE PDF as UR-1 and the u.ae working-hours page | Spec 06 UR-4. Keys `labour.restday.premium`, `labour.restday.max_consecutive` | VERIFIED |
| RP-08 | Weekly rest: the worker is granted a paid weekend of not less than one day, according to the contract or work regulation. A Cabinet resolution may add weekend days. The law does not name the day | From 2 Feb 2022. Open | Decree-Law Art. 21 | Same MoHRE PDF as UR-1 | Spec 06 (rest day), spec 01 `calendar.weekend_days` | VERIFIED |
| RP-09 | Government working week (not a rule for private-sector site labour): federal government entities work 07:30 to 15:30 Monday to Thursday and 07:30 to 12:00 on Fridays; Saturday and Sunday are the weekend, from 1 Jan 2022. Abu Dhabi, Dubai, Ajman, Umm Al Quwain, Ras Al Khaimah and Fujairah governments adopted a similar system. Sharjah government works Monday to Thursday, 07:30 to 15:30, with a Friday to Sunday weekend | From 1 Jan 2022. Open | u.ae statement of government decisions (no article) | <https://u.ae/en/information-and-services/jobs/Sector-of-employment/working-in-uae-government-sector/working-hours-in-the-public-sector> | Spec 01 `calendar.weekend_days` defaults per emirate profile | VERIFIED |
| RP-10 | Whether private-sector employers are obliged to follow the government weekend: press coverage of the December 2021 announcement says they are not, and the labour law (RP-08) leaves it to the contract. No official statement was fetched | n/a | None official | None | Spec 01 §6.6 company calendars | UNVERIFIED |

### 2.3 Public holidays and the calendar

| Rule id | Fact | Effective | Instrument and article | Official URL | Consumed by | Status |
| --- | --- | --- | --- | --- | --- | --- |
| UR-5 (list) | Public holidays, applicable to both the public and private sectors: Gregorian New Year, 1 January; Eid Al Fitr, 1 to 3 Shawwal (4 days, the page says "4 days"; if Ramadan lasts 30 days, day 30 is an official holiday); Arafah Day, 9 Dhu al-Hijjah; Eid Al Adha, 10 to 12 Dhu al-Hijjah (3 days); Hijri New Year, 1 Muharram; Prophet Mohammed's birthday, 12 Rabi' Awwal; National Day, 2 and 3 December (2 days). Islamic holidays are determined by moon sighting. The page was updated 29 Oct 2026 | Open (list as of 29 Oct 2026) | Cabinet Resolution No. 27 of 2024 on public holidays (the page cites Art. 3; the resolution text was not read, see RP-12) | <https://u.ae/en/information-and-services/public-holidays-and-religious-affairs/public-holidays> | Spec 06 UR-5; spec 01 `calendar.public_holidays`; spec 03 SLA calendar | VERIFIED |
| UR-5 (pay) | The worker is entitled to official days off with full pay on public holidays defined by a Cabinet resolution. Work on a public holiday: another day off for each day worked, or the wage for that day plus not less than 50% of the basic wage for that day | From 2 Feb 2022. Open | Decree-Law Art. 28(1) and (2) | Same MoHRE PDF as UR-1 | Spec 06 UR-5. Key `labour.holiday.premium` | VERIFIED |
| RP-11 | A public holiday cannot be transferred to another day if it coincides with another public holiday or falls on the weekend (the u.ae page quotes Art. 3 of Cabinet Resolution No. 27 of 2024) | Open | Cabinet Resolution No. 27 of 2024 Art. 3, as quoted by u.ae | <https://u.ae/en/information-and-services/public-holidays-and-religious-affairs/public-holidays> | Spec 01 §6.6 holiday pack | VERIFIED |
| RP-12 | The full text of Cabinet Resolution No. 27 of 2024: whether the Cabinet may transfer other holidays, and how the dates are announced. A search summary says transfers to the start or end of the week are allowed except Eid, but the portal that holds the text (`uaelegislation.gov.ae`) returned HTTP 403 | Open | Cabinet Resolution No. 27 of 2024 | <https://uaelegislation.gov.ae> (HTTP 403) | Spec 01 §6.6 | UNVERIFIED |
| RP-13 | **How a pack gets updated.** The u.ae page gives the holidays as Hijri or fixed dates. The Gregorian dates of Eid, Arafah, Hijri New Year and the Prophet's birthday depend on moon sighting and are announced each year. No official announcement page or channel was fetched, so the channel (Cabinet, MoHRE circular or another body) is not confirmed. The spec 01 model stores each holiday as a rule plus the announced Gregorian dates entered by a platform admin once announced. Ramadan start and end follow the same moon-sighting process | Each year | None found | None fetched | Spec 01 §6.6 | UNVERIFIED |

### 2.4 Leave, wages, end of service and WPS

| Rule id | Fact | Effective | Instrument and article | Official URL | Consumed by | Status |
| --- | --- | --- | --- | --- | --- | --- |
| UR-6 | Annual leave with full wage of not less than: 30 days for each year of service; 2 days for each month if service is more than 6 months and less than a year; a leave for parts of the last year if service ends before the balance is used | From 2 Feb 2022. Open | Decree-Law Art. 29(1) | Same MoHRE PDF as UR-1 | Spec 06 UR-6, R-32 | VERIFIED |
| RP-14 | Carry-forward and cash in lieu: a worker may carry forward not more than half of the annual leave to the following year, or agree with the employer to a cash allowance. When service ends, the balance is paid in cash at the basic wage. The Implementing Regulation refers to "Clauses (8) and (9) of Article (29)" of the Decree-Law, but the extracted Art. 29 shows only clauses 1 and 2 (see section 5) | From 2 Feb 2022. Open | Cabinet Resolution No. 1 of 2022 Art. 19 | Same MoHRE PDF as UR-1 | Spec 06 UR-6, R-32 | VERIFIED |
| UR-7 | Sick leave: notify the employer within 3 working days with a medical report; no paid sick leave during probation (the employer may grant unpaid leave on a medical report); after probation up to 90 days a year, the first 15 days full pay, the next 30 days half pay, the rest unpaid; no wage where the sickness results from the worker's misconduct as defined in the Implementing Regulation; the employer may end service after sick leave if the worker cannot return, paying all entitlements | From 2 Feb 2022. Open | Decree-Law Art. 31(1) to (5) | Same MoHRE PDF as UR-1 | Spec 06 UR-7, R-34 | VERIFIED |
| RP-15 | Misconduct for sick-leave pay: no wage if the disease resulted from the worker's misconduct such as alcohol or drug use, or from violating safety instructions that the worker acknowledged. A report from the concerned authorities proving it is a prerequisite | From 2 Feb 2022. Open | Cabinet Resolution No. 1 of 2022 Art. 20 | Same MoHRE PDF as UR-1 | Spec 06 UR-7 | VERIFIED |
| UR-8 | Maternity leave: 60 days (first 45 days full wage, next 15 days half wage); up to 45 days further unpaid absence for sickness caused by pregnancy or childbirth; 30 days full pay plus 30 days unpaid for a child needing a constant companion. Parental leave: 5 working days within 6 months of birth. Bereavement: 5 days for a spouse, 3 days for mother, father, son, brother, sister, grandson, grandfather or grandmother | From 2 Feb 2022. Open | Decree-Law Art. 30(1), (2), (4) and Art. 32(1) | Same MoHRE PDF as UR-1 | Spec 06 UR-8 | VERIFIED |
| UR-9 | End-of-service gratuity, full-time foreign worker with at least one year of continuous service: 21 days' wage for each of the first five years and 30 days' wage for each year after that; proportional for parts of a year (after one year is completed); unpaid absence days are not counted; calculated on the last basic wage (for monthly, weekly or daily wages); total not more than two years' wage; the employer may deduct amounts payable under law or judgment. A UAE national's benefit follows the pension legislation | From 2 Feb 2022. Open | Decree-Law Art. 51(1) to (7) | Same MoHRE PDF as UR-1 and <https://u.ae/en/information-and-services/jobs/Sector-of-employment/employment-in-the-private-sector/end-of-service-benefits-for-employees-in-the-private-sector> | Spec 06 UR-9, R-35. Keys `labour.eosb.*` | VERIFIED |
| RP-17 | Payment of entitlements: the employer pays wages and all other entitlements within 14 days of the end date of the contract term. Art. 53 was amended by Federal Decree-Law No. 9 of 2024 | From 2 Feb 2022, as amended in 2024. Open | Decree-Law Art. 53 | Same MoHRE PDF as UR-1 and the u.ae end-of-service page | Spec 06 R-35 (final settlement) | VERIFIED |
| RP-18 | End of service for part-time and other work patterns: the percentage is (contract hours per year divided by full-time contract hours per year) multiplied by 100, applied to the full-time benefit. Gratuity does not apply to temporary employment shorter than one year. The u.ae page states this as Art. 30 of Cabinet Resolution No. 1 of 2022; the Implementing Regulation text was not read for this article | From 2 Feb 2022. Open | Cabinet Resolution No. 1 of 2022 Art. 30 (as stated on u.ae); Decree-Law Art. 52 | <https://u.ae/en/information-and-services/jobs/Sector-of-employment/employment-in-the-private-sector/end-of-service-benefits-for-employees-in-the-private-sector> | Spec 06 UR-9 (part-time scope) | VERIFIED |
| RP-19 | MoHRE voluntary Savings Scheme: an optional alternative to gratuity in which the employer pays monthly into an investment fund approved by the Securities and Commodities Authority. It applies to the private sector and free zones. Its start date, contribution rules and legal basis were not read, and the u.ae page does not name the instrument | Start date not found | Not named on the page | <https://u.ae/en/information-and-services/jobs/Sector-of-employment/employment-in-the-private-sector/end-of-service-benefits-for-employees-in-the-private-sector> | Spec 06 UR-9 (alternative scheme not modelled) | UNVERIFIED |
| RP-20 | A month is 30 days and a year is 365 days when applying the Decree-Law. Dates are calculated on the Gregorian calendar | From 2 Feb 2022. Open | Decree-Law Art. 67 | Same MoHRE PDF as UR-1 | Spec 06 R-28, R-35 | VERIFIED |
| UR-23 | Deductions from wages are allowed only in the listed cases: loan recovery with written consent and no interest; recovery of overpayment up to 20% of the wage; legal contributions; savings fund; approved services with written agreement; fines under the approved penalty regulation up to 5% of the wage; judgment debts up to a quarter of the wage (alimony may exceed it); damage caused by the worker up to 5 days' wage per month. Total deductions are capped (the Decree-Law text read lists the caps above; the overall cap in spec 06 was not re-checked) | From 2 Feb 2022. Open | Decree-Law Art. 25(1) | Same MoHRE PDF as UR-1 | Spec 06 UR-23, R-27 | VERIFIED |
| RP-21 | Wages are paid in UAE dirhams, or in another currency if both parties agree in the contract | From 2 Feb 2022. Open | Decree-Law Art. 22(3) | Same MoHRE PDF as UR-1 | Spec 06 payroll currency | VERIFIED |
| UR-10 (due date) | The first day of each Gregorian month is the unified due date for paying the wages of the preceding Gregorian month in private-sector establishments. A payment after that date is a delay. Establishments pay through the Wage Protection System approved by the Ministry, or other systems the Ministry adopts, and submit documents proving payment | From 1 Jun 2026 (Art. 8). Issued 12 May 2026. Repeals Ministerial Resolution No. 598 of 2022 (Art. 7). Open | Ministerial Resolution No. 340 of 2026, Art. 1 | <https://www.mohre.gov.ae/assets/download/1f19ab7b/Ministerial%20Resolution%20No.%200340%20of%202026.pdf.aspx> | Spec 06 UR-10, R-31. Key `wps.payment.due_day` | VERIFIED |
| UR-10 (85% test) | An establishment is compliant if, no later than the due date, it transfers at least 85% of the total wages due to its workers. A worker is not deemed unpaid if the worker receives at least 85% of the entitled wage and the difference results from lawful deductions or withholdings | From 1 Jun 2026. Open | Ministerial Resolution No. 340 of 2026, Art. 2(1) and (2) | Same Resolution 340 PDF | Spec 06 UR-10. Key `wps.compliance.min_share_bp` (8500 basis points) | VERIFIED |
| UR-10 (exclusions) | Excluded from the WPS: a worker with a wage claim in court or an executive instrument; a worker with an absconding report during its validity; a worker whose liberty is restricted by an order or judgment; a worker on approved unpaid leave; seafarers on ships (on request); foreign workers of foreign establishments paid outside the UAE (on request and with the worker's approval); mission permit workers for up to 3 months; fishing boats and public taxis owned by individual citizens; banks and financial institutions; places of worship | From 1 Jun 2026. Open | Ministerial Resolution No. 340 of 2026, Art. 4 | Same Resolution 340 PDF | Spec 06 UR-10 | VERIFIED |
| UR-11 | Actions for late wages, counted from the due date (Annex 1): from day 0 electronic monitoring; from day 2 alerts; day 5 suspension of new work permits; day 11 the administrative fine under Cabinet Resolution No. 21 of 2020 (repeat violation within six months, with reclassification to the Third Category under Ministerial Resolution No. 209 of 2022); day 16 automatic registration of labour disputes and permit suspension for targeted establishments, an executive instrument for fewer than 50 workers or collective dispute registration for 50 or more, and precautionary attachment; day 21 a travel ban on the person in charge, and notification of the Public Prosecution in the cases listed (for example, construction-sector establishments, or groups of establishments of one owner, with 25 or more unpaid workers) | From 1 Jun 2026. Open | Ministerial Resolution No. 340 of 2026, Art. 3 and Annex 1 | Same Resolution 340 PDF | Spec 06 UR-11, R-31 | VERIFIED |
| UR-12 | WPS Salary Information File (SIF) layout and file naming. Resolution 340 of 2026 names the WPS but does not set the file layout. Third-party guides describe EDR, EVP and SCR records and a 25-character file name, but they disagree on date formats, and one source says layouts vary by agent bank. No official specification was found | Not found | Not found | None | Spec 06 UR-12, §10.1. Key `wps.sif.layout_version` | UNVERIFIED |

### 2.5 VAT

The VAT texts are the MoF consolidated English versions. The Decree-Law was amended by Federal Decree-Law No. 18 of 2022 (from 1 Jan 2023), No. 16 of 2024 (from 30 Oct 2024) and No. 16 of 2025 (from 1 Jan 2026). The Executive Regulation was amended by Cabinet Decisions including No. 46 of 2020, No. 24 of 2021, No. 88 of 2021, No. 99 of 2022, No. 100 of 2024 and No. 100 of 2025.

| Rule id | Fact | Effective | Instrument and article | Official URL | Consumed by | Status |
| --- | --- | --- | --- | --- | --- | --- |
| V-1 | Standard VAT rate: 5% on any supply or import | From 1 Jan 2018. Open | Federal Decree-Law No. 8 of 2017, Art. 3 | <https://mof.gov.ae/wp-content/uploads/2025/12/Federal-Decree-Law-No.-8-of-2017-and-amendments-en-3.12.25.pdf> | Spec 07 V-1, §7.9. Key `vat.rate.standard` (500 basis points) | VERIFIED |
| V-2 | Date of supply: tax is calculated on the date of supply of goods or services, the earliest of the dates in Art. 25 (goods transferred or placed at the recipient's disposal; assembly or installation completed; import date; completion of the services; receipt of payment or issue of the tax invoice) | From 1 Jan 2018. Open | Decree-Law 8/2017 Art. 25 | Same MoF Decree-Law PDF | Spec 07 V-2. Key `vat.supply.general` | VERIFIED |
| V-3 | Date of supply for a contract with periodic payments or consecutive invoices: the earliest of the issue of any tax invoice, the payment due date stated on the tax invoice, receipt of payment, and one year after the goods or services were provided | From 1 Jan 2023 (Art. 26 amended by Decree-Law 18 of 2022). Open | Decree-Law 8/2017 Art. 26(1) | Same MoF Decree-Law PDF | Spec 07 V-3, §5.1. Key `vat.supply.periodic` | VERIFIED |
| TR-2 | Whether a given construction contract falls under Art. 25 (completion of services) or Art. 26 (periodic payments or consecutive invoices) depends on the contract terms | n/a | Decree-Law Art. 25 and 26 | Same MoF Decree-Law PDF | Spec 07 TR-2 | NEEDS-PROFESSIONAL-REVIEW |
| V-4 | Where tax is due because a payment is made or a tax invoice is issued, it is due to the extent of the payment or the invoice amount; the rest follows the Decree-Law | From 1 Jan 2018. Open | Cabinet Decision No. 52 of 2017 (Executive Regulation) Art. 19 | <https://mof.gov.ae/wp-content/uploads/2026/10/Cabinet-Decision-No.-52-of-2017-of-the-Executive-Regulation-of-Federal-Decree-Law-No-8-of-2017-and-its-amendments_En.pdf> | Spec 07 V-4. Key `vat.supply.extent` | VERIFIED |
| V-5 | A registrant issues a tax invoice within 14 days of the date of supply under Art. 25 or 26. The Executive Regulation may set other periods or immediate issue (those exceptions were not read) | From 1 Jan 2023 (Art. 67 amended by Decree-Law 18 of 2022). Open | Decree-Law 8/2017 Art. 67(1) and (2) | Same MoF Decree-Law PDF | Spec 07 V-5, R-16. Key `vat.invoice.issue_days` (14) | VERIFIED |
| V-6 | Retention: no provision on the date of supply of retained amounts was found in the MoF consolidated Decree-Law or Executive Regulation. A secondary source in spec 07 summarises FTA guidance, which was not opened | n/a | None found in the texts read | None | Spec 07 V-6, R-28, TR-1. Key `vat.retention.mode` | NEEDS-PROFESSIONAL-REVIEW |
| V-7 | Tax credit notes: the Decree-Law has a chapter on credit notes (Art. 70 begins with the conditions when output tax is reduced). The particulars list in the Executive Regulation (Art. 60) was not read | From 1 Jan 2018. Open | Decree-Law Art. 70; Executive Regulation Art. 60 | Same MoF PDFs | Spec 07 V-7, R-14 | UNVERIFIED |
| V-8 | Reverse charge on import: a taxable person who imports concerned goods or services for business is treated as making a taxable supply to itself, accounts for the due tax and issues no tax invoice to itself | From 1 Jan 2023 (Art. 48 amended by Decree-Law 18 of 2022; clause 1 amended by Decree-Law 16 of 2025) | Decree-Law 8/2017 Art. 48(1) | Same MoF Decree-Law PDF | Spec 07 V-8. Key `vat.rcm.enabled` | VERIFIED |
| V-9 | Conditions for reverse charge on imported goods: registered at the time of import; sufficient details for the FTA to verify; own customs registration number given for that import; cooperation with FTA rules. Otherwise tax is accounted under Art. 50 of the Executive Regulation | Open | Executive Regulation Art. 48(1) and (2) | Same MoF Executive Regulation PDF | Spec 07 V-9. Key `vat.rcm.goods.conditions` | VERIFIED |
| V-10 | Services or goods received in the UAE with a UAE place of supply from a supplier with no UAE residence who does not charge tax are treated as concerned goods or services. The recipient accounts for tax at the rate that would apply domestically, and keeps the supplier invoice (and the customs statement for goods) | Open | Executive Regulation Art. 48(3) and (4) | Same MoF Executive Regulation PDF | Spec 07 V-10. Key `vat.rcm.services` | VERIFIED |
| RP-22 | Place-of-supply classification of imported services (for partial recovery and for the reverse-charge entries) needs judgement | n/a | Executive Regulation Art. 21 onwards | Same MoF Executive Regulation PDF | Spec 07 TR-4 | NEEDS-PROFESSIONAL-REVIEW |
| RP-23 | **Reverse charge for construction services.** The Decree-Law Art. 48 provides a domestic reverse charge only for crude or refined oil, natural gas and pure hydrocarbons that the recipient resells or uses to produce or distribute energy (Art. 48(3)). No provision for construction services was found in the Decree-Law or the Executive Regulation. The Executive Regulation Art. 21(1)(e) puts services of "preparation, coordination and performance of construction, destruction, maintenance, conversion and similar work" among services related to real estate for the place of supply | Open | Decree-Law Art. 48(3); Executive Regulation Art. 21 | Same MoF PDFs | Spec 07 §7.3 | NEEDS-PROFESSIONAL-REVIEW |
| RP-24 | A tax invoice in a currency other than AED shows the AED amounts and the rate of exchange applied. The amount is converted into AED at the exchange rate approved by the Central Bank of the State at the date of supply. Whether the Central Bank's monthly VAT table is the approved rate was not re-checked | From 1 Jan 2018. Open | Decree-Law Art. 69; Executive Regulation Art. 59(1)(k) | Same MoF PDFs | Spec 07 V-17, R-20. Key `fx.rate.vat_source` | VERIFIED |
| RP-25 | Tax invoice particulars (tax invoice and simplified tax invoice): the words "Tax Invoice"; names, addresses and TRN of supplier and recipient (where registered); sequential invoice number; issue date; date of supply if different; description; unit price, quantity, tax rate and amount in AED; discount; gross amount; tax amount and exchange rate; a reverse-charge statement where it applies | From 1 Jan 2018, amended by Cabinet Decisions No. 100 of 2024 and No. 100 of 2025 | Executive Regulation Art. 59(1) and (2) | Same MoF Executive Regulation PDF | Spec 07 §7.2, R-13, R-15. Key `vat.invoice.particulars` | VERIFIED |
| RP-26 | Record keeping: records related to real estate are kept for 15 years after the end of the tax period they relate to; capital asset records are kept for at least 10 years. The general period is in the Tax Procedures Law (spec 07 V-16), which was not read | Open | Executive Regulation Art. 71(2); Decree-Law Art. 60(2) | Same MoF PDFs | Spec 07 V-16. Key `tax.records.retention_years` | VERIFIED |

### 2.6 Corporate tax

| Rule id | Fact | Effective | Instrument and article | Official URL | Consumed by | Status |
| --- | --- | --- | --- | --- | --- | --- |
| C-1 | Corporate tax: 0% on the portion of taxable income up to AED 375,000 and 9% on taxable income above AED 375,000 (the Decree-Law leaves the amount to a Cabinet decision; Cabinet Decision No. 116 of 2022 sets it) | Decree-Law applies to tax periods starting on or after 1 June 2023 (Art. 69, replaced by Decree-Law 60 of 2023). Cabinet Decision 116 of 2022 issued 30 Dec 2022, effective 15 days after publication. Open | Decree-Law 47/2022 Art. 3(1); Cabinet Decision No. 116 of 2022 Arts. 2 and 3 | <https://mof.gov.ae/wp-content/uploads/2026/01/Federal-Decree-Law-No.-47-of-2022-and-its-amendments-en-v13.1.26.pdf> and <https://mof.gov.ae/wp-content/uploads/2023/04/Cabinet-Decision-No-116-of-2022-on-the-annual-Taxable-Income-subject-to-Corporate-Tax.pdf> | Spec 07 C-1. Keys `ct.rate.standard` (900 basis points), `ct.threshold.zero_band` (AED 375,000 as minor units) | VERIFIED |
| RP-27 | Qualifying free zone persons: 0% on qualifying income and 9% on other taxable income (the qualifying conditions are in Art. 18 and Cabinet decisions, not read). The Cabinet may impose a top-up tax on multinational enterprises so the total effective rate is 15% (Art. 3(3), added by Decree-Law 60 of 2023) | Open | Decree-Law 47/2022 Art. 3(2) and (3) | Same MoF Decree-Law PDF | Spec 07 C-8 (not modelled) | VERIFIED |
| C-2 | Entertainment, amusement and recreation expenditure: 50% is deductible, subject to Art. 28. It applies to expenditure for customers, shareholders, suppliers and other business partners (meals, accommodation, transportation, admission fees, related facilities and equipment, and other items the Minister specifies). Treatment of staff-only events is not stated | From tax periods starting on or after 1 Jun 2023. Open | Decree-Law 47/2022 Art. 32 | Same MoF Decree-Law PDF | Spec 07 C-2, TR-8. Key `ct.entertainment.deductible_pct` | NEEDS-PROFESSIONAL-REVIEW |
| C-3 | No deduction is allowed for: gifts to non-qualifying entities; fines and penalties other than amounts awarded as compensation for damages or breach of contract; bribes; distributions to owners; amounts withdrawn by natural persons; corporate tax; recoverable input VAT; foreign income tax; others the Cabinet specifies. Whether liquidated damages count as "compensation for breach of contract" or as penalties needs judgement | From tax periods starting on or after 1 Jun 2023. Open | Decree-Law 47/2022 Art. 33 | Same MoF Decree-Law PDF | Spec 07 C-3, TR-7. Key `ct.nondeductible.categories` | NEEDS-PROFESSIONAL-REVIEW |
| C-4 | Transactions between related parties must meet the arm's length standard, using one of five methods (comparable uncontrolled price, resale price, cost plus, transactional net margin, transactional profit split) or another method if none of them can reasonably apply. Further conditions may come from FTA decisions | From tax periods starting on or after 1 Jun 2023. Open | Decree-Law 47/2022 Art. 34(1) to (4). Art. 35 and 36 not read | Same MoF Decree-Law PDF | Spec 07 C-4. Key `ct.tp.arms_length` | NEEDS-PROFESSIONAL-REVIEW |
| C-7 | Small business relief: a resident taxable person may elect to be treated as having no taxable income where revenue for the period and previous periods does not exceed a threshold set by the Minister, and other conditions are met. The threshold (AED 3,000,000) comes from Ministerial Decision No. 73 of 2023, which was not fetched in this pass. The end date is 31 Dec 2029 under Ministerial Decision No. 131 of 2026, from the Ministry's announcement; the decision text was not read and a tax professional must confirm it before go-live (`docs/product/research/regulatory-verifications.md` item 3) | Art. 21 open; threshold not verified here, end date from the Ministry announcement | Decree-Law 47/2022 Art. 21; Ministerial Decision No. 73 of 2023 | MoF decision text not fetched | Spec 07 C-7, TR-10. Keys `ct.sbr.threshold`, `ct.sbr.effective_to` | UNVERIFIED |

## 3. Dubai pack

Dubai applies the Federal pack. These rows are the Dubai-specific rules that specs 03, 04, 05 and 06 cite.

| Rule id | Fact | Effective | Instrument and article | Official URL | Consumed by | Status |
| --- | --- | --- | --- | --- | --- | --- |
| UAE-4 (decree) | Safety in construction works in Dubai follows the Code of Construction Safety Practice, prepared by Dubai Municipality (DM) with the competent entity and approved by a resolution of the DM Director General. The Code applies to all zones in Dubai including special development zones and free zones such as DIFC (Art. 3). Contractors and engineering consultancy firms must comply (Art. 4). The Code is binding once published on the DM and competent-entity websites, with the force of legislation published in the Official Gazette (Art. 5). DM must publish the first Code within three months of the Decree coming into force (Art. 2(b)) | Issued 7 Apr 2025. In force three months after Official Gazette publication (Art. 11). The publication date is not on the fetched page | Dubai Decree No. (19) of 2025 Concerning Safety in Construction Works, Arts. 1 to 5 and 11 | <https://dlp.dubai.gov.ae/Legislation%20Reference/2025/Decree%20No.%20(19)%20of%202025%20Concerning%20Safety%20in%20Construction%20Work.html> | Spec 04 UAE-4. Key `hse.dubai.safety_code` | VERIFIED |
| RP-28 | The exact start date of Decree No. 19 of 2025 (three months after the Official Gazette publication date) | About 3 August 2025 (Official Gazette 715 of 3 May 2025 plus three months, a computed day: R2-23) | Decree Art. 11 | Section 10 | Spec 04 UAE-4 | UNVERIFIED |
| UAE-4 (penalties) | The Chairman of the Executive Council issues a resolution that specifies the violations and the administrative penalties and measures (Art. 7). DM and competent-entity employees nominated by resolutions act as law-enforcement officers and may inspect sites and issue violation reports (Art. 8). The penalty amounts were not found | As above | Decree Art. 7 and 8 | Same Dubai decree page | Spec 04 UAE-4 | UNVERIFIED |
| RP-29 | The Decree repeals Administrative Resolution No. 51 of 2008 (the former Code of Construction Safety Practice) and contradicting provisions | As above | Decree Art. 10 | Same Dubai decree page | Spec 04 UAE-4 (see section 5, conflicts) | VERIFIED |
| UAE-6 (Dubai) | Deadlines for notifying DM of accidents, and the recipients, in the Code of Construction Safety Practice. The DM PDF returned a web page, not the document | Call at once, written report within 72 hours; DDA zones 1 and 5 working days (section 10, R2-04) | Code of Construction Safety Practice | <https://www.dm.gov.ae/wp-content/uploads/2024/11/11-6-1-The-periodical-inspection-and-reviewing-of-the-building-sites.pdf> returned a web page shell | Spec 04 §5.6, R-37, UAE-6 | UNVERIFIED |
| UR-19 | Lifting equipment: DM guideline DM-HSD-GU48-ECLA2 (V5, 2025) on examination and certification of cranes, hoists, lifts and other lifting equipment by an EIAC-accredited third party. The DM PDF returned a web page, not the document | Not found | DM guideline DM-HSD-GU48-ECLA2 V5 | <https://www.dm.gov.ae/wp-content/uploads/2025/02/DM-HSD-GU48-ECLA2_Technical-Guidelines-for-Examination-and-Certification-of-Cranes-Hoists-Lifts-and-Other-Lifting-Equipment_V5.pdf> returned a web page shell | Spec 06 UR-19, R-36; spec 04 R-24 | UNVERIFIED |
| RP-30 | DM periodic site-inspection reports by the supervising consultant: "at least one report every two weeks" through Dubai BPS, and a report after a stoppage of more than three consecutive months. These came from a search summary of a DM circular; the circular itself could not be opened | Not found | DM circular 11-6-1 (periodical inspection of building sites) | <https://www.dm.gov.ae/wp-content/uploads/2024/11/11-6-1-The-periodical-inspection-and-reviewing-of-the-building-sites.pdf> returned a web page shell | Spec 03 §7.2 (DM row) | UNVERIFIED |
| RP-31 | The Dubai Land Department technical report showing the percentage of completion of a project expires three months from the date of the last technical report; the developer then pays for a new one. The report is prepared by the technical auditor at the Real Estate Regulatory Agency, and its fee is paid in advance through the OQOOD self-registration system. The FAQ states the fee as AED 15,070 in one answer and AED 15,000 in another, so the fee is not a rule value | Open | Dubai Land Department FAQ on development services (no article) | <https://dubailand.gov.ae/en/frequently-asked-questions/> | Spec 03 §7.4. Key `reporting.dld.technical_report_validity_months` (3) | VERIFIED |
| RP-32 | Escrow (Dubai): payments from the escrow account are only for contractors, consultants and marketing, with marketing limited to 5% of total sales; the account trustee's engineer visits the site to verify construction stages before releasing payments; 5% of the escrow account is retained and released one year after the units are registered to the buyers, not one year after completion (section 10, R2-24; escrow is out of scope, L-055) (Art. 14 of the Escrow Account Law, Law No. 8 of 2007) | Open | Law No. 8 of 2007 Art. 14, as described in the DLD FAQ | <https://dubailand.gov.ae/en/frequently-asked-questions/> | Spec 05 UAE-1, UAE-4; key `escrow.retention_pct` (owned by spec 05) | VERIFIED |
| RP-33 | Dubai Government works a four-and-a-half-day week like the federal government (government entities only; not a rule for private site labour) | From 1 Jan 2022 | u.ae statement (see RP-09) | <https://u.ae/en/information-and-services/jobs/Sector-of-employment/working-in-uae-government-sector/working-hours-in-the-public-sector> | Spec 01 emirate calendar defaults | VERIFIED |

## 4. Abu Dhabi pack

Only the rules that specs 03, 04 and 05 cite for Abu Dhabi.

| Rule id | Fact | Effective | Instrument and article | Official URL | Consumed by | Status |
| --- | --- | --- | --- | --- | --- | --- |
| RP-34 | The Department of Municipalities and Transport (DMT) announced on 27 March 2026 a package of four administrative decisions that implement Law No. (3) of 2015 (as amended by Law 2 of 2025) on the regulation of the real estate sector in Abu Dhabi. One decision regulates the mechanism and controls for disbursement from real estate project escrow accounts before 20% project completion. The others cover owners' committees and jointly owned property, and refunds on cancelled units | Announced 27 Mar 2026 | Law No. 3 of 2015 as amended by Law No. 2 of 2025; DMT administrative decisions (numbers not on the announcement) | <https://www.mediaoffice.abudhabi/en/infrastructure/department-of-municipalities-and-transport-issues-regulatory-decisions-to-enhance-transparency-and-governance-in-real-estate-sector-in-abu-dhabi/> | Spec 03 §7.2 (ADREC row); spec 05 UAE-6 | VERIFIED |
| RP-35 | Details of the early-access escrow route: a bank guarantee of at least 20% of the construction cost based on a recent engineering report, issued by an ADREC-approved bank; early return of the guarantee at 60% completion with enough escrow balance; an ADREC-approved engineering consultancy issues the technical report; Decision No. 24 of 2025 in force from 28 Feb 2026. These come from law-firm commentary. The decision text was not read, and the commentary sources do not agree on every detail | In force on its Official Gazette publication 2/2026 (R2-25); commentary said 28 Feb 2026 | Administrative Decision No. 24 of 2025 (text not read) | None official | Spec 03 §7.2; spec 05 UAE-6 | UNVERIFIED |
| RP-36 | DMT Circular No. 9 of 2026 on the roles of supervision consultants and contractors: certified technical reports signed by both, filed through the Unified Permitting System for designated project categories. Only law-firm commentary was found; the official announcement was not located | 2026 | DMT Circular No. 9 of 2026 (text not read) | None official | Spec 03 §7.2 (DMT row) | UNVERIFIED |
| UAE-6 (Abu Dhabi) | OSHAD incident reporting deadlines (a law-firm briefing says 24 hours for serious incidents). No official text was fetched in this pass. Later: 24 hours for a fatality, 3 working days for other serious incidents (section 10, R2-02) | Not found | OSHAD framework | None official | Spec 04 UAE-6, R-37 | UNVERIFIED |
| RP-37 | Abu Dhabi Government works a four-and-a-half-day week like the federal government (government entities only) | From 1 Jan 2022 | u.ae statement (see RP-09) | <https://u.ae/en/information-and-services/jobs/Sector-of-employment/working-in-uae-government-sector/working-hours-in-the-public-sector> | Spec 01 emirate calendar defaults | VERIFIED |

## 5. Conflicts between sources and recent changes

### 5.1 Conflicts found

| Item | Conflict | What this document uses |
| --- | --- | --- |
| Dubai Decree No. 19 of 2025 and the Code | Spec 04 UAE-4 says the Decree "refers to the Code of Construction Safety Practice (Administrative Resolution No. 51 of 2008)". The Decree text (Art. 10) **repeals** Administrative Resolution No. 51 of 2008, and Art. 2 says a new Code is to be approved by a DM Director General resolution | The Decree text (RP-29). Spec 04 UAE-4 needs correcting, and the current Code text is not yet read (UAE-6, UR-19 stay UNVERIFIED) |
| Midday-break eight-hour cap | A search summary (and earlier spec text) mentions a cap of eight working hours a day in the ban period. Res. 44/2022 Art. 3, the MoHRE guidance page and the u.ae working-hours page do not say so | No cap is recorded (RP-04, UNVERIFIED) |
| 2026 midday penalty | Press reports for 2026 repeat AED 5,000 per worker and AED 50,000. The only official source is the 2025 MoHRE release | 2025 only is VERIFIED (UAE-2) |
| Annual leave clauses | The Implementing Regulation Art. 19 refers to "Clauses (8) and (9) of Article (29)" of the Decree-Law. The extracted Art. 29 shows two clauses | The clauses actually read (Art. 29(1) and Reg. Art. 19). The text of Art. 29 should be checked against the Arabic original or the gazette copy |
| Article numbering in the MoHRE labour-law PDF | In the PDF text extraction, the overtime paragraphs sit under a heading that reads "Article (18)" while the contents list gives Art. 17 Working Hours, Art. 18 Consecutive Working Hours and Art. 19 Overtime. The extraction mixes two columns | The contents list numbering (Art. 17, 18, 19), which agrees with spec 06 and the u.ae page |
| DLD technical report fee | AED 15,070 in one FAQ answer and AED 15,000 in another | No fee is recorded as a rule value (RP-31) |
| Private-sector weekend | Press says private employers need not follow the government weekend; no official text found | Only Decree-Law Art. 21 is used (RP-08); RP-10 is UNVERIFIED |
| WPS SIF date format | Third-party guides give both YYMMDD and YYYYMMDD | Nothing recorded (UR-12 UNVERIFIED) |
| Abu Dhabi early-access escrow | Law-firm sources differ on whether the 60% figure belongs to the guarantee route | Nothing relied on (RP-35 UNVERIFIED) |

### 5.2 Changes in the last three years (December 2023 to December 2026)

| Date | Change | Source |
| --- | --- | --- |
| 1 Nov 2023 | Federal Decree-Law No. 60 of 2023 amends the Corporate Tax Decree-Law (including Art. 3(3) top-up tax and Art. 69 on tax periods) | MoF consolidated text, RP-27 |
| 2024 | Federal Decree-Law No. 9 of 2024 revises some provisions of the labour law (Art. 53 is marked as amended by it) | MoHRE PDF, RP-17 |
| 2024 | Ministerial Resolution No. 516 of 2024 amends Art. 4 (labour accommodation) of Res. 44/2022 | MoHRE PDF, UR-14 |
| 30 Oct 2024 | Federal Decree-Law No. 16 of 2024 amends the VAT Decree-Law | MoF consolidated text |
| 2024 | Cabinet Resolution No. 27 of 2024 on public holidays (non-transfer rule) | u.ae, RP-11 |
| 7 Apr 2025 | Dubai Decree No. 19 of 2025 on construction safety (repeals Administrative Resolution No. 51 of 2008) | Dubai legislation page, RP-29 |
| 2025 | Cabinet Decision No. 100 of 2024 and No. 100 of 2025 amend the VAT Executive Regulation (including Art. 59 tax invoices) | MoF consolidated text, RP-25 |
| 15 Oct 2025 | Federal Decree-Law No. 28 of 2025 amends the Corporate Tax Decree-Law | MoF consolidated text |
| 1 Jan 2026 | Federal Decree-Law No. 16 of 2025 amends the VAT Decree-Law (including Art. 48(1)) | MoF consolidated text, V-8 |
| 27 Mar 2026 | Abu Dhabi DMT announces four decisions under Law No. 3 of 2015 as amended by Law No. 2 of 2025 | Abu Dhabi Media Office, RP-34 |
| 12 May 2026 (in force 1 Jun 2026) | Ministerial Resolution No. 340 of 2026 on the WPS replaces Ministerial Resolution No. 598 of 2022 | MoHRE PDF, UR-10 |
| 31 Dec 2029 | End of corporate-tax small business relief (Ministerial Decision 131 of 2026, Ministry announcement; text not read; tax professional to confirm) | C-7 |

## 6. Rules in the specs that this pass did not re-check

These rules appear in specs 03, 04, 06 and 07. They were not part of this pass, or their official text could not be reached, so their spec status stands. Each one needs its own verification before it is encoded.

| Spec rule | Subject | Reason it is not covered here |
| --- | --- | --- |
| Spec 04 UAE-7 | LTIFR and TRIR normalisers | No UAE source was found by spec 04 either |
| Spec 04 UAE-8 | Decennial liability (Civil Code) and the new Civil Transactions Law | Out of scope of the minimum list. Spec 05 Q-T7 tracks it |
| Spec 04 UAE-9 | Al Sa'fat, Estidama, waste manifests | Out of scope of the minimum list |
| Spec 06 UR-15 | PDPL (Federal Decree-Law No. 45 of 2021) | Out of scope of the minimum list |
| Spec 06 UR-16 | Customs duty (5% general rate) | The u.ae page returned 404 to spec 06 and was not retried |
| Spec 06 UR-17, UR-18 | Mirsal 2, other customs systems | Out of scope of the minimum list |
| Spec 07 V-11 | TRN format (15 digits) | Not found in the VAT texts read |
| Spec 07 V-12 | FTA TRN verification service | FTA web tool, API not confirmed |
| Spec 07 V-13 to V-15 | E-invoicing decisions and timeline | Not part of the minimum list. The MoF Guidelines were not re-opened |
| Spec 07 V-16 | General tax-record retention (Tax Procedures Law) | Law not read (RP-26 covers only the two periods read) |
| Spec 07 C-5, C-6 | Transfer-pricing documentation thresholds and deadlines | Ministerial Decision No. 97 of 2023 not fetched |
| Spec 07 F-1 | AED to USD peg (3.6725) | Central Bank table not re-fetched |
| Spec 07 F-2 | IFRS 15, IAS 21, IAS 37 | IFRS text not read |

## 7. Items for the owner's local browser session

Everything marked UNVERIFIED above, grouped by what is needed. The cloud fetch was refused or returned a page shell for the first two groups, so these need a real browser.

### A. Pages that blocked the fetch

1. `uaelegislation.gov.ae` (HTTP 403): Cabinet Resolution No. 27 of 2024 on public holidays, for RP-12 and the announcement mechanism in RP-13.
2. `dm.gov.ae` PDFs (returned a web page): the periodic inspection circular (RP-30), the Code of Construction Safety Practice and its incident notification deadlines (UAE-6 Dubai), and the DM lifting equipment guideline DM-HSD-GU48-ECLA2 V5 (UR-19).

### B. Official texts not located or not read

1. Administrative Decision No. 19 of 2023 on occupational safety and labour accommodation (midday-ban procedures manual, RP-02).
2. Cabinet Resolution No. 13 of 2009 and Ministerial Resolution No. 212 of 2014 (accommodation figures, UR-14).
3. MoHRE 2026 midday-break announcement and penalty (UAE-2 for 2026).
4. The WPS SIF file specification from MoHRE or the Central Bank (UR-12).
5. The annual announcement channel for Islamic holiday dates and the Ramadan period (RP-13).
6. Executive Regulation Art. 15(4) full list and Decree-Law Art. 20 (RP-07), and Art. 29(8) and (9) (section 5.1).
7. The MoHRE Savings Scheme instrument and start date (RP-19).
8. The Dubai Decree No. 19 of 2025 gazette publication date and the Chairman's penalty resolution (RP-28, UAE-4 penalties).
9. Abu Dhabi: the Arabic text of Administrative Decision No. 24 of 2025, the DMT Circular No. 9 of 2026 announcement, and OSHAD reporting deadlines (RP-35, RP-36, UAE-6).
10. VAT: Executive Regulation Art. 60 credit-note particulars (V-7); Ministerial Decision No. 73 of 2023 for small business relief (C-7).
11. Private-sector weekend position (RP-10).

### C. Needs professional review before go-live (NEEDS-PROFESSIONAL-REVIEW)

1. VAT: date of supply for retention (V-6); Art. 25 versus Art. 26 for each contract type (TR-2); place-of-supply for imported services (RP-22); whether any reverse charge applies to construction services (RP-23).
2. Corporate tax: entertainment deduction (C-2), fines versus contractual damages and liquidated damages (C-3), and transfer pricing (C-4).

## 8. Seed entries for the `@pm/rules` loader

This section turns the VERIFIED rows (and the midday-break row, which is NEEDS-PROFESSIONAL-REVIEW) into the manifest shape of `packages/rules` (PR #44, `manifest.ts`, re-checked 2026-12-07 at commit `c87c22b`; the PR is being revised, so re-check field names before seeding). It is draft data, not a released pack: the version is `0.1.0`, no `content_hash` is set, and `sealPack` computes it at seed time.

### 8.1 Sources

Every source below is `verified: false`. `verified_by` and `verified_on` stay empty until a human checks the source and the rule values that cite it. Under `context: "production"` the loader refuses a pack with an unverified source, which is the intended safeguard.

| id | title | issuer | url | retrieved_on | verified |
| --- | --- | --- | --- | --- | --- |
| `fed-dl-33-2021` | Federal Decree-Law No. 33 of 2021 on labour relations, with amendments (English translation) | MoHRE | <https://www.mohre.gov.ae/assets/download/7b5f3974/Federal%20Decree-Law%20No.%2033%20of%202021%20Regarding%20the%20Regulation%20of%20Employment%20Relationship%20and%20its%20amendments_638990571068264034.pdf.aspx> | 2026-12-07 | false |
| `fed-cr-1-2022` | Cabinet Resolution No. 1 of 2022, Implementing Regulation of the labour law (same PDF, English translation) | MoHRE | <https://www.mohre.gov.ae/assets/download/7b5f3974/Federal%20Decree-Law%20No.%2033%20of%202021%20Regarding%20the%20Regulation%20of%20Employment%20Relationship%20and%20its%20amendments_638990571068264034.pdf.aspx> | 2026-12-07 | false |
| `fed-mr-44-2022` | Ministerial Resolution No. 44 of 2022 and its amendments (English translation) | MoHRE | <https://mohre.gov.ae/assets/download/4f4a2f6a/ministerial-resolution-no-44-of-2022-and-its-amendments.aspx> | 2026-12-07 | false |
| `mohre-midday-page` | MoHRE guidance page: the midday break | MoHRE | <https://www.mohre.gov.ae/en/guidance-and-awareness-portal-new/the-midday-break> | 2026-12-07 | false |
| `fed-mr-340-2026` | Ministerial Resolution No. 340 of 2026 on the Wage Protection System | MoHRE | <https://www.mohre.gov.ae/assets/download/1f19ab7b/Ministerial%20Resolution%20No.%200340%20of%202026.pdf.aspx> | 2026-12-07 | false |
| `uae-working-hours` | Working hours in the private sector | u.ae | <https://u.ae/en/information-and-services/jobs/sector-of-employment/employment-in-the-private-sector/working-hours> | 2026-12-07 | false |
| `mof-vat-decree-law` | Federal Decree-Law No. 8 of 2017 on VAT, consolidated with amendments (not an official translation) | Ministry of Finance | <https://mof.gov.ae/wp-content/uploads/2025/12/Federal-Decree-Law-No.-8-of-2017-and-amendments-en-3.12.25.pdf> | 2026-12-07 | false |
| `mof-vat-exec-reg` | Cabinet Decision No. 52 of 2017, VAT Executive Regulation, consolidated (not an official translation) | Ministry of Finance | <https://mof.gov.ae/wp-content/uploads/2026/10/Cabinet-Decision-No.-52-of-2017-of-the-Executive-Regulation-of-Federal-Decree-Law-No-8-of-2017-and-its-amendments_En.pdf> | 2026-12-07 | false |
| `mof-ct-decree-law` | Federal Decree-Law No. 47 of 2022 on corporate tax, consolidated (not an official translation) | Ministry of Finance | <https://mof.gov.ae/wp-content/uploads/2026/01/Federal-Decree-Law-No.-47-of-2022-and-its-amendments-en-v13.1.26.pdf> | 2026-12-07 | false |
| `mof-cd-116-2022` | Cabinet Decision No. 116 of 2022 on the taxable income subject to corporate tax | Ministry of Finance | <https://mof.gov.ae/wp-content/uploads/2023/04/Cabinet-Decision-No-116-of-2022-on-the-annual-Taxable-Income-subject-to-Corporate-Tax.pdf> | 2026-12-07 | false |
| `dld-faq` | Dubai Land Department frequently asked questions (development services) | Dubai Land Department | <https://dubailand.gov.ae/en/frequently-asked-questions/> | 2026-12-07 | false |

### 8.2 Precedence ruling

No entry is `binding`. Federal labour-law rules are not `binding`: DIFC and ADGM have their own employment laws, so a free-zone pack must be able to override within its zone. Every entry uses plain `most_specific_wins`. No instrument read in this pass says it binds lower jurisdictions. The federal VAT and corporate-tax rules are also marked `most_specific_wins`, but they are federal-only and no emirate or free-zone pack should redefine them. If a professional reviewer finds an instrument that binds lower jurisdictions, change that one entry to `binding`.

### 8.3 Federal pack entries

Key names follow the `percentage_bp` rule: overtime and rest-day premiums end in `_bp` (2500 and 5000), so they replace the `*_multiplier` names in spec 06, which needs a rename. Where an official text gives no commencement date, the entry takes the pack start and says so in its `note`. A seed reviewer must replace that date once the instrument is read. For VAT, the entries start on the date of the amendment read (1 Jan 2023), because the earlier text was not read.

```json
{
  "pack_id": "federal",
  "title": "Federal UAE source draft",
  "jurisdiction": {
    "level": "federal"
  },
  "version": "0.1.0",
  "effective_from": "2018-01-01",
  "rules": [
    {
      "key": "hse.midday_break.window",
      "value": {
        "type": "parameters",
        "value": {
          "start_month_day": "06-15",
          "end_month_day": "09-15",
          "start_time": "12:30",
          "end_time": "15:00"
        }
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-mr-44-2022",
      "effective_from": "2022-02-03",
      "note": "Rows UAE-1, UR-13 (status NEEDS-PROFESSIONAL-REVIEW: Administrative Decision 19/2023 unread). Recurs every year; the dates are month-day pairs in UAE local time"
    },
    {
      "key": "hse.hso.min_workers_construction",
      "value": {
        "type": "number",
        "value": 100,
        "unit": "workers"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-mr-44-2022",
      "effective_from": "2022-02-03",
      "note": "Row UAE-3 (HSO required for every industrial establishment and for construction establishments with this many workers or more)"
    },
    {
      "key": "labour.accommodation.min_workers",
      "value": {
        "type": "number",
        "value": 50,
        "unit": "workers"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-mr-44-2022",
      "effective_from": "2022-02-03",
      "note": "Row UR-14 (rule); text as amended by Ministerial Resolution 516 of 2024, amendment date not read. Source to be re-checked: section 10 R2-21"
    },
    {
      "key": "labour.accommodation.max_monthly_wage",
      "value": {
        "type": "money",
        "amount_minor": 150000,
        "currency": "AED"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-mr-44-2022",
      "effective_from": "2022-02-03",
      "note": "Row UR-14 (rule); local authorities may raise it after consulting MoHRE. Source to be re-checked: section 10 R2-21"
    },
    {
      "key": "labour.hours.normal_daily",
      "value": {
        "type": "number",
        "value": 8,
        "unit": "hours"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-1 (Art. 17(1))"
    },
    {
      "key": "labour.hours.normal_weekly",
      "value": {
        "type": "number",
        "value": 48,
        "unit": "hours"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-1 (Art. 17(1))"
    },
    {
      "key": "labour.hours.max_without_break",
      "value": {
        "type": "number",
        "value": 5,
        "unit": "hours"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row RP-05 (Art. 18; breaks total at least one hour and are not counted as working hours)"
    },
    {
      "key": "labour.hours.ramadan_reduction",
      "value": {
        "type": "number",
        "value": 2,
        "unit": "hours"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-cr-1-2022",
      "effective_from": "2022-02-02",
      "note": "Row UR-2 (Implementing Regulation Art. 15(2)); the Ramadan dates are announced data, not part of this rule"
    },
    {
      "key": "labour.overtime.day_premium_bp",
      "value": {
        "type": "percentage_bp",
        "basis_points": 2500
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-3 (premium): not less than 25% on top of the basic wage for the hour (Art. 19(2))"
    },
    {
      "key": "labour.overtime.night_premium_bp",
      "value": {
        "type": "percentage_bp",
        "basis_points": 5000
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-3 (premium): not less than 50% between 22:00 and 04:00 (Art. 19(3)); shift workers excluded"
    },
    {
      "key": "labour.overtime.night_window",
      "value": {
        "type": "parameters",
        "value": {
          "from": "22:00",
          "to": "04:00"
        }
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-3 (premium)"
    },
    {
      "key": "labour.overtime.max_daily",
      "value": {
        "type": "number",
        "value": 2,
        "unit": "hours"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-3 (limits): exception for work needed to prevent serious loss or accident (Art. 19(1))"
    },
    {
      "key": "labour.hours.max_per_three_weeks",
      "value": {
        "type": "number",
        "value": 144,
        "unit": "hours"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-cr-1-2022",
      "effective_from": "2022-02-02",
      "note": "Row UR-3 (limits) (Implementing Regulation Art. 15(3))"
    },
    {
      "key": "labour.restday.premium_bp",
      "value": {
        "type": "percentage_bp",
        "basis_points": 5000
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-4: another day off, or the day's wage plus not less than 50% of the basic wage for that day (Art. 19(4))"
    },
    {
      "key": "labour.restday.max_consecutive",
      "value": {
        "type": "number",
        "value": 2,
        "unit": "days"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-4 (Art. 19(5)); day workers excepted"
    },
    {
      "key": "labour.restday.min_days_per_week",
      "value": {
        "type": "number",
        "value": 1,
        "unit": "days"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row RP-08 (Art. 21); the law does not name the day"
    },
    {
      "key": "labour.holiday.premium_bp",
      "value": {
        "type": "percentage_bp",
        "basis_points": 5000
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-5 (pay): another day off, or the day's wage plus not less than 50% (Art. 28(2))"
    },
    {
      "key": "labour.leave.annual.days_per_year",
      "value": {
        "type": "number",
        "value": 30,
        "unit": "days"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-6 (Art. 29(1))"
    },
    {
      "key": "labour.leave.annual.days_per_month_partial",
      "value": {
        "type": "number",
        "value": 2,
        "unit": "days"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-6: service over 6 months and under a year (Art. 29(1))"
    },
    {
      "key": "labour.leave.annual.carry_forward_max_bp",
      "value": {
        "type": "percentage_bp",
        "basis_points": 5000
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-cr-1-2022",
      "effective_from": "2022-02-02",
      "note": "Row RP-14: at most half of the annual leave (Implementing Regulation Art. 19; the clause cross-reference is a source conflict, see section 5)"
    },
    {
      "key": "labour.leave.sick.max_days_per_year",
      "value": {
        "type": "number",
        "value": 90,
        "unit": "days"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-7 (Art. 31); after probation"
    },
    {
      "key": "labour.leave.sick.pay_tiers",
      "value": {
        "type": "parameters",
        "value": {
          "full_pay_days": 15,
          "half_pay_days": 30,
          "rest": "unpaid"
        }
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-7 (Art. 31)"
    },
    {
      "key": "labour.leave.sick.notify_working_days",
      "value": {
        "type": "number",
        "value": 3,
        "unit": "working days"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-7 (Art. 31(1)); a medical report is required"
    },
    {
      "key": "labour.leave.maternity.pay_tiers",
      "value": {
        "type": "parameters",
        "value": {
          "total_days": 60,
          "full_pay_days": 45,
          "half_pay_days": 15
        }
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-8 (Art. 30)"
    },
    {
      "key": "labour.leave.parental.days",
      "value": {
        "type": "number",
        "value": 5,
        "unit": "working days"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-8 (Art. 30(4)): within 6 months of birth"
    },
    {
      "key": "labour.leave.bereavement.days",
      "value": {
        "type": "parameters",
        "value": {
          "spouse": 5,
          "close_family": 3
        }
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-8 (Art. 32(1)): close family as listed in the Art. 32(1) text"
    },
    {
      "key": "labour.eosb.days_per_year_first_five",
      "value": {
        "type": "number",
        "value": 21,
        "unit": "days of wage"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-9 (Art. 51); last basic wage; proportional for parts of a year after one year"
    },
    {
      "key": "labour.eosb.days_per_year_after_five",
      "value": {
        "type": "number",
        "value": 30,
        "unit": "days of wage"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-9 (Art. 51)"
    },
    {
      "key": "labour.eosb.min_service_years",
      "value": {
        "type": "number",
        "value": 1,
        "unit": "years"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-9 (Art. 51)"
    },
    {
      "key": "labour.eosb.cap_wage_years",
      "value": {
        "type": "number",
        "value": 2,
        "unit": "years of wage"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-9 (Art. 51): total not more than two years' wage"
    },
    {
      "key": "labour.settlement.pay_within_days",
      "value": {
        "type": "number",
        "value": 14,
        "unit": "days"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row RP-17 (Art. 53, as amended by Federal Decree-Law 9 of 2024; amendment date not read)"
    },
    {
      "key": "labour.calendar.days_per_month",
      "value": {
        "type": "number",
        "value": 30,
        "unit": "days"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row RP-20 (Art. 67)"
    },
    {
      "key": "labour.calendar.days_per_year",
      "value": {
        "type": "number",
        "value": 365,
        "unit": "days"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row RP-20 (Art. 67)"
    },
    {
      "key": "labour.wage.default_currency",
      "value": {
        "type": "string",
        "value": "AED"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row RP-21 (Art. 22(3)): another currency only if the contract says so"
    },
    {
      "key": "labour.deduction.overpayment_recovery_max_bp",
      "value": {
        "type": "percentage_bp",
        "basis_points": 2000
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-23 (Art. 25(1)); other caps are in the same Article. The overall cap used in spec 06 was not re-checked"
    },
    {
      "key": "labour.deduction.penalty_max_bp",
      "value": {
        "type": "percentage_bp",
        "basis_points": 500
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-23 (Art. 25(1))"
    },
    {
      "key": "labour.deduction.judgment_debt_max_bp",
      "value": {
        "type": "percentage_bp",
        "basis_points": 2500
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-23 (Art. 25(1)); alimony may exceed it"
    },
    {
      "key": "labour.deduction.damage_max_days_per_month",
      "value": {
        "type": "number",
        "value": 5,
        "unit": "days of wage"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-dl-33-2021",
      "effective_from": "2022-02-02",
      "note": "Row UR-23 (Art. 25(1))"
    },
    {
      "key": "wps.payment.due_day",
      "value": {
        "type": "number",
        "value": 1,
        "unit": "day of month"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-mr-340-2026",
      "effective_from": "2026-06-01",
      "note": "Row UR-10 (due date): the first day of each Gregorian month for the preceding month's wages (Art. 1); replaces Ministerial Resolution 598 of 2022 (Art. 7)"
    },
    {
      "key": "wps.compliance.min_share_bp",
      "value": {
        "type": "percentage_bp",
        "basis_points": 8500
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-mr-340-2026",
      "effective_from": "2026-06-01",
      "note": "Row UR-10 (85% test) (Art. 2(1), (2))"
    },
    {
      "key": "wps.late.escalation_days",
      "value": {
        "type": "parameters",
        "value": {
          "alerts_from_day": 2,
          "permit_suspension_day": 5,
          "fine_day": 11,
          "dispute_registration_day": 16,
          "travel_ban_day": 21
        }
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "fed-mr-340-2026",
      "effective_from": "2026-06-01",
      "note": "Row UR-11 (Art. 3 and Annex 1), days counted from the due date; the conditions for each step are in the Annex"
    },
    {
      "key": "vat.rate.standard",
      "value": {
        "type": "percentage_bp",
        "basis_points": 500
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "mof-vat-decree-law",
      "effective_from": "2018-01-01",
      "note": "Row V-1 (Art. 3)"
    },
    {
      "key": "vat.invoice.issue_days",
      "value": {
        "type": "number",
        "value": 14,
        "unit": "days"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "mof-vat-decree-law",
      "effective_from": "2023-01-01",
      "note": "Row V-5 (Art. 67(1), (2)); text as amended by Decree-Law 18 of 2022, history before 2023 not read"
    },
    {
      "key": "vat.rcm.enabled",
      "value": {
        "type": "boolean",
        "value": true
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "mof-vat-decree-law",
      "effective_from": "2023-01-01",
      "note": "Row V-8 (Art. 48(1)); text as amended, history before 2023 not read. Conditions are in rows V-9 and V-10 (informational)"
    },
    {
      "key": "tax.records.retention.real_estate_years",
      "value": {
        "type": "number",
        "value": 15,
        "unit": "years"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "mof-vat-exec-reg",
      "effective_from": "2018-01-01",
      "note": "Row RP-26 (Executive Regulation Art. 71(2)); counted from the end of the tax period"
    },
    {
      "key": "tax.records.retention.capital_asset_min_years",
      "value": {
        "type": "number",
        "value": 10,
        "unit": "years"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "mof-vat-decree-law",
      "effective_from": "2018-01-01",
      "note": "Row RP-26 (Decree-Law Art. 60(2))"
    },
    {
      "key": "ct.rate.standard",
      "value": {
        "type": "percentage_bp",
        "basis_points": 900
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "mof-ct-decree-law",
      "effective_from": "2023-06-01",
      "note": "Row C-1 (Art. 3(1)): rate on taxable income above the zero band"
    },
    {
      "key": "ct.threshold.zero_band",
      "value": {
        "type": "money",
        "amount_minor": 37500000,
        "currency": "AED"
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "mof-cd-116-2022",
      "effective_from": "2023-06-01",
      "note": "Row C-1 (Cabinet Decision 116 of 2022 Arts. 2, 3): income up to this amount is taxed at 0%"
    }
  ]
}
```

### 8.4 Dubai pack entries

```json
{
  "pack_id": "dubai",
  "title": "Dubai source draft",
  "jurisdiction": {
    "level": "emirate",
    "emirate": "dubai"
  },
  "version": "0.1.0",
  "effective_from": "2007-01-01",
  "rules": [
    {
      "key": "escrow.retention_bp",
      "value": {
        "type": "percentage_bp",
        "basis_points": 500
      },
      "kind": "statutory",
      "precedence": "most_specific_wins",
      "source": "dld-faq",
      "effective_from": "2007-01-01",
      "note": "Row RP-32 (Law No. 8 of 2007 Art. 14, described in the DLD FAQ): released one year after the units are registered (corrected, section 10 R2-24; escrow is out of scope, L-055). Key owned by spec 05; the commencement date is not read, so the entry uses the pack start (the year of the law)"
    }
  ]
}
```

The Abu Dhabi pack has no seed entry from this pass. Official sources are now named for permit, soil, inspection and accident-reporting rules (section 10).

### 8.5 No rule key (informational)

These rows have no rule key, so there is nothing to seed. They are facts a human or a later spec edit will use.

| Row | Why there is no key |
| --- | --- |
| RP-01 | The list of exempt activities is prose. |
| RP-03 | Employer obligations in prose (shade, water, first aid). |
| UAE-2 (2025) | A penalty for one season only, from a news release. |
| UAE-5 | The notification rule rests on a u.ae page; the instrument it cites (Ministerial Resolution 657 of 2022) was not read. |
| RP-06 | A rule on what counts as working time, with exceptions in prose. |
| RP-09, RP-33, RP-37 | Government-entity working week, not a private-sector rule. |
| UR-5 (list), RP-11 | The holiday list, and the non-transfer rule: the instrument date (Cabinet Resolution 27 of 2024) was not read, so no `effective_from` can be set. The dates of moon-sighted holidays are announced data (RP-13). |
| RP-15 | A misconduct definition in prose. |
| RP-18 | The part-time gratuity formula needs a formula type that the manifest lacks. |
| UR-10 (exclusions) | A list of excluded categories. |
| V-2, V-3, V-4, V-9, V-10, RP-24, RP-25 | VAT rules written as conditions or lists. Spec 07 keys such as `vat.supply.general` need a `parameters` value that spec 07's authors define. |
| RP-27 | Free-zone rate and top-up tax need conditions that were not read. |
| RP-29, UAE-4 (decree) | Dubai Decree 19 of 2025 is an instrument reference, and the Code it points to was not read. |
| RP-31 | DLD technical-report validity (3 months): the FAQ gives no instrument or commencement date. Seed it once the instrument is read. |
| RP-34 | An announcement of Abu Dhabi decisions, not a rule value. |

## 9. Notes for the seed migration

- Use `kind: statutory` for every entry in this document. Contractual defaults (retention percentage, liquidated damages cap, payment terms) are not in this document (ADR-0006).
- Dates are half-open `[effective_from, effective_to)` in the `@pm/rules` format. A rule with a start date and no end date is open-ended.
- A source may be marked `verified` only by a human, with `verified_by` and `verified_on`. Rows marked UNVERIFIED or NEEDS-PROFESSIONAL-REVIEW must stay in packs with an unverified source, so `context: "production"` refuses them until review.
- Money values use integer minor units with a currency code. Percentages use basis points, as in the `@pm/rules` README.

## 10. Second pass: a reference supplied by the owner (2026-12-23)

The owner supplied a reference of UAE construction regulations (L-071), good enough for testing. This pass fetched nothing: every link below is the one the reference gives, and none has been opened for this page. Nothing becomes VERIFIED because of it, and nothing here is legal advice.

| Mark | Meaning |
| --- | --- |
| NAMED | The reference says it checked an official source. Official source named, not yet confirmed by a professional |
| UNVERIFIED | The reference gives a secondary source, or nothing |

### 10.1 Corrections and new facts

Each row names its entry in the reference, which is in `docs/product/source/regulations/`. A statement elsewhere in `docs/` that rests on this pass cites the row. The entry carries the article, the official link and its own mark.

| Id | Fact | Instrument | Source | Mark | Entry |
| --- | --- | --- | --- | --- | --- |
| R2-01 | A work injury is reported to the medical authority, the police and MoHRE; accidents immediately, the Ministry within 48 hours | Cabinet Resolution 33 of 2022 | <https://uaelegislation.gov.ae/en/legislations/1559/download> | NAMED | [FED-OSH-003](../product/source/regulations/uae-federal-law-and-fire-code.md) |
| R2-02 | Abu Dhabi: fatality 24 hours, other serious incident 3 working days | ADOSH-SF Mechanism 11.0 v4.0 | <https://www.adphc.gov.ae/-/media/Project/ADPHC/ADPHC/PDF/OSHAD-SF/Mechanisms/11---Incident-Notification-Eng.pdf> | NAMED | [AUH-OSH-009](../product/source/regulations/uae-1-abu-dhabi.md) |
| R2-03 | Sharjah, to Sharjah Police: fatality 24 hours, reportable injury and dangerous occurrence 72 hours, occupational disease 30 days. The SPSA is dissolved | OSHJ-CoP-17 Issue 3, May 2026; Decree-Law of 9 September 2025 | <https://www.shjpolice.gov.ae/CodeOfPracticeAndGuidelines/en>, <https://og.shj.ae/TashView.aspx?I=1753931> | NAMED | [SHJ-OHS-013](../product/source/regulations/uae-3-sharjah.md) |
| R2-04 | Dubai: DM call at once and written report within 72 hours; DDA report 1 working day, investigation 5; DMCC and Trakhees 24 hours for serious incidents, Trakhees 72 hours for minor ones in industrial operations | DM Safety Guide 2026; DDA Circular 636 | <https://dmpmedia.dm.gov.ae/uploads/2026/07/Safety-Guide-for-Construction-Works.pdf>, <https://dda.gov.ae/-/media/B5BED29B23A74069A89EE9A5434D9828.pdf> (the first pass cites another copy of Circular 636), DMCC <https://jlt.ae/hubfs/C5-Migrated-Files/All-Files/HSE_Regulations.pdf>, Trakhees <https://pcfc.ae/en/Rules%20and%20Regulations/Trakhees/Environment,%20Health%20&%20Safety/Freezone%20Industrial%20Operations/Rules%20&%20Regulations/PCFC-TRK-EHS-IO-REG-04.0%20Occupational%20Health%20and%20Safety.pdf> | NAMED | [DXB-SAF-005](../product/source/regulations/uae-2-dubai.md), [DXB-DDA-009](../product/source/regulations/uae-2-dubai.md), [DXB-S2-180](../product/source/regulations/uae-2-dubai.md), [DXB-G3-042](../product/source/regulations/uae-2-dubai.md) |
| R2-05 | DM permit: 6 months, renewable 3 times, may be cancelled if work has not started in 3 months or stops for more than 3. DDA permit: 4 years | Local Order 3 of 1999 Arts 8, 9 | <https://dlp.dubai.gov.ae/Legislation%20Reference/Local%20Order%20No.%20(3)%20of%201999%20Regulating%20Construction%20Works.html> | NAMED | [DXB-S2-092](../product/source/regulations/uae-2-dubai.md), [DXB-DDA-003](../product/source/regulations/uae-2-dubai.md) |
| R2-06 | Dubai night work 20:00 to 07:00; DDA zones work 07:00 to 20:00 | DM Safety Guide 2026; DDA Circular 613 | <https://dmpmedia.dm.gov.ae/uploads/2026/07/Safety-Guide-for-Construction-Works.pdf>, <https://dda.gov.ae/-/media/0B9530ED4E8B447AA50403C87DC7B38D.pdf> | NAMED | [DXB-SAF-007](../product/source/regulations/uae-2-dubai.md), [DXB-DDA-008](../product/source/regulations/uae-2-dubai.md) |
| R2-07 | Lifts and lifting equipment examined every 12 months by an EIAC-accredited body (GU48). The DM Safety Guide gives site hoists 6 months: open, see R2-18 | DM guideline DM-HSD-GU48-ECLA2 V5 | <https://dmpmedia.dm.gov.ae/uploads/2025/02/DM-HSD-GU48-ECLA2_Technical-Guidelines-for-Examination-and-Certification-of-Cranes-Hoists-Lifts-and-Other-Lifting-Equipment_V5.pdf> | NAMED | [DXB-HSD-005](../product/source/regulations/uae-2-dubai.md) |
| R2-08 | No completion certificate without Al Safat Silver | DM Circular 10-1-1 | <https://www.dm.gov.ae/documents/circular-10-1-1/> | NAMED | [DXB-GRN-001](../product/source/regulations/uae-2-dubai.md) |
| R2-09 | Abu Dhabi soil report contents; soil tests inside the plot are permit works | Administrative Decision 365 of 2024 | <https://www.abudhabi.gov.ae/-/media/sites/adgov/gazettes/2024/ar/12th-part-2-arabic-2024.ashx> | NAMED | [AUH-BLD-012](../product/source/regulations/uae-1-abu-dhabi.md) |
| R2-10 | Abu Dhabi permit: 30 days, silence is refusal; lapses if not drawn in 12 months (renewable once); void if not started in 6 months, cancellable after a 6-month stop; the engineering office applies | Administrative Decision 182 of 2017 Arts 10, 20, 23, 30 | <https://www.dmt.gov.ae/-/media/Project/DMT/DMT/E-Library/executive-regulations-of-the-building-works-law.pdf> | NAMED | [AUH-BLD-002](../product/source/regulations/uae-1-abu-dhabi.md) |
| R2-11 | ADOSH-SF v4.0 (15 July 2024), codes v4.1 (16 February 2026) replaces OSHAD-SF 3.1 | ADOSH-SF | <https://www.adphc.gov.ae/en/Legislation> | NAMED | [AUH-OSH-002](../product/source/regulations/uae-1-abu-dhabi.md) |
| R2-12 | Abu Dhabi inspection requests from shoring to the completion and occupancy finals | Administrative Decision 182 of 2017 Art. 33 | As R2-10 | NAMED | [AUH-BLD-002](../product/source/regulations/uae-1-abu-dhabi.md) |
| R2-13 | Ras Al Khaimah: soil investigation for all buildings, Municipality-registered ISO/IEC 17025 laboratory | RAK structural regulations, third issue, December 2025 | <https://mun.rak.ae/wp-content/uploads/Ras-Al-Khaimah-Structural-Regulations-2025.pdf> | NAMED | [RAK-STR-016](../product/source/regulations/uae-6-ras-al-khaimah.md) |
| R2-14 | Ras Al Khaimah: silence is approval. Permit decision 5 days in the law, 30 on the service card. Completion 5 days in the law, 3 on the card. NOCs from Etihad Water and Electricity. **Both times are open** | Law 1 of 2009; service cards ZP02, ZS06 | <https://www.rak.ae/wps/portal/rak/legislative-committee/legislation-search>, <https://sanad.mun.rak.ae/docs/services-card-english-temp-49> | NAMED | [RAK-WEB-001](../product/source/regulations/uae-6-ras-al-khaimah.md), [RAK-PMT-001](../product/source/regulations/uae-6-ras-al-khaimah.md), [RAK-PMT-014](../product/source/regulations/uae-6-ras-al-khaimah.md) |
| R2-15 | Ajman: the soil report is a permit document, from a laboratory licensed in Ajman | Ajman Municipality and Planning Department service guide 2021 | <https://www.am.gov.ae/wp-content/uploads/2021/11/Ajman-Municipality-and-Planning-Department-Service-Guide-2021.pdf> | NAMED | [AJM-WEB-014](../product/source/regulations/uae-4-ajman.md), [AJM-BLD-010](../product/source/regulations/uae-4-ajman.md) |
| R2-16 | The uaefreezonefinder guides for Umm Al Quwain and Fujairah are not to be relied on. The utility is Etihad Water and Electricity | Etihad WE NOC regulations, March 2026 | <https://www.etihadwe.ae/Documents/Policy/en/WG01-NOCregulation-VR%2301.pdf> | NAMED for the utility | [UAQ-EWE-001](../product/source/regulations/uae-5-umm-al-quwain.md), [FUJ-UTL-001](../product/source/regulations/uae-7-fujairah.md) |
| R2-17 | A fire safety certificate (1 year) for every building except stand-alone private houses and villas, needed for the completion certificate. For Sharjah, Civil Defence states drawing approval and completion certificate for buildings generally | Cabinet Resolution 24 of 2012 as amended, Arts 2 to 4 | <https://uaelegislation.gov.ae/en/legislations/2959/download>, <https://scda.shj.ae/en/faqs> | NAMED | [FED-FIRE-003](../product/source/regulations/uae-federal-law-and-fire-code.md), [SHJ-G3-014](../product/source/regulations/uae-3-sharjah.md) |
| R2-18 | Inspection intervals differ by place: Sharjah 6 or 12 months and a 7-day scaffold inspection; DDA scaffold certificate no more than a week old; federal weekly written scaffold inspection, yearly hoist examination. DM's own texts give hoists 6 months (Safety Guide) and 12 (GU48): **open** | Sharjah CoP-10, CoP-23; DDA Circular 656 of 2026; Administrative Decision 19 of 2023 | <https://www.shjpolice.gov.ae/CodeOfPracticeAndGuidelines/en>, <https://dda.gov.ae/-/media/171599AE71DA44BA9DAA25F8C9A844C7.pdf>, <https://government.ae/-/media/Documents-2nd-half-2023/Administrative-Decision-No-19-of-2023-Relating-to-Occupational-Safety-and-Health--Labour-Accomedatio.pdf> | NAMED | [SHJ-OHS-008](../product/source/regulations/uae-3-sharjah.md), [DXB-DDA-010](../product/source/regulations/uae-2-dubai.md), [FED-OSH-006](../product/source/regulations/uae-federal-law-and-fire-code.md), [DXB-S2-097](../product/source/regulations/uae-2-dubai.md), [DXB-HSD-005](../product/source/regulations/uae-2-dubai.md) |
| R2-19 | Connected smoke detectors (Hassantuk) in all homes, villas included, before the completion certificate | Cabinet Resolutions 61, 85 and 90 of 2020 | <https://uaelegislation.gov.ae/en/legislations/1486/download> | NAMED | [FED-FIRE-010](../product/source/regulations/uae-federal-law-and-fire-code.md) |
| R2-20 | A telecom acceptance certificate from the operator (e& or du) is needed for the completion certificate | TDRA building telecommunications manual V3.0 | <https://tdra.gov.ae/en/Pages/Resources> | NAMED | [FED-G3-TEL-001](../product/source/regulations/uae-federal-law-and-fire-code.md) |
| R2-21 | Labour housing: Ministerial Resolution 122 of 2026 (in force 27 February 2026) replaces Art. 4 of Resolution 44 of 2022 and Resolution 516 of 2024; thresholds unchanged. Space and facility figures: a government summary of Cabinet Resolution 13 of 2009 and Ministerial Resolution 212 of 2014 | As named | <https://app.reallaw.ai/en/legal-table/doc/initial-edition-4636>, <https://u.ae/en/information-and-services/jobs/Sector-of-employment/employment-in-the-private-sector/labour-accommodation> | UNVERIFIED | [FED-OSH-010](../product/source/regulations/uae-federal-law-and-fire-code.md) |
| R2-22 | Civil Transactions Law, in force 1 June 2026: Arts 821 to 824 (ten years, joint; Art. 821(4) leaves recourse against subcontractors to contract or fault; no exclusion or cap; three years to claim); Art. 340 lets a court reduce or refuse agreed damages | Federal Decree-Law 25 of 2025 | <https://uaelegislation.gov.ae/en/legislations/4011/download> | NAMED | [FED-CIV-007](../product/source/regulations/uae-federal-law-and-fire-code.md), [FED-CIV-016](../product/source/regulations/uae-federal-law-and-fire-code.md) |
| R2-23 | Dubai Decree 19 of 2025 in force about 3 August 2025 (computed) | Decree 19 of 2025 Art. 11 | <https://www.dm.gov.ae/documents/decree-no-19-of-2025-concerning-safety-in-construction-work-in-the-emirate-of-dubai/> | NAMED | [DXB-LAW-008](../product/source/regulations/uae-2-dubai.md) |
| R2-24 | Escrow 5% released one year after the units are registered. Out of scope (L-055); only the statement is corrected. The Arabic of Art. 14 is to be checked | Law 8 of 2007 Art. 14 | <https://dubailand.gov.ae/media/x0bf21ii/book.pdf> | NAMED | [DXB-DLD-003](../product/source/regulations/uae-2-dubai.md) |
| R2-25 | Abu Dhabi Administrative Decision 24 of 2025 is in force on its Official Gazette publication | Administrative Decision 24 of 2025 | <https://dmtlegislationhub.dmt.gov.ae/legal-portal/api/documents/93a1a833-4d83-4803-b576-6c6c7e76499b> | NAMED | [AUH-REL-006](../product/source/regulations/uae-1-abu-dhabi.md) |
| R2-26 | A traffic impact study, approved by the RTA, before the building permit at 150 or more peak-hour trips | Dubai Law 6 of 2006 Art. 5; Administrative Resolution 603 of 2021 | <https://dlp.dubai.gov.ae> (no link to the instrument itself) | NAMED | [DXB-B3-012](../product/source/regulations/uae-2-dubai.md), [DXB-B3-013](../product/source/regulations/uae-2-dubai.md) |
| R2-27 | Ajman building permit: Civil Defence approval, except residential and agricultural | Ajman service 3278 | <https://www.ajman.ae/en/servicecatalog/services/3278> | NAMED | [AJM-G3-001](../product/source/regulations/uae-4-ajman.md) |
| R2-28 | Sharjah City: licensed soil laboratory, boreholes at least 8 m deep on a grid of at most 30 m, one to 30 m | Building guide 2026, art. 12.9 | <https://portal.shjmun.gov.ae/SiteAssets/Education/PDF/Building_Conditions_and_Specifications_Regulations_2026.pdf> | NAMED | [SHJ-BLD-028](../product/source/regulations/uae-3-sharjah.md) |
| R2-29 | Dubai contracting law: the penalty for a repeat is capped at AED 200,000; in force 15 January 2026 | Law 7 of 2025 | <https://www.dm.gov.ae/documents/law-no-7-of-2025-regulating-contracting-activities-in-the-emirate-of-dubai/> | NAMED | [DXB-LAW-004](../product/source/regulations/uae-2-dubai.md) |
| R2-30 | Abu Dhabi: Circular 9 of 2026 on supervision during construction, announced 14 October | Circular 9 of 2026 | <https://www.zawya.com/en/press-release/government-news/urban-planning-and-permits-centre-issues-circular-to-streamline-construction-procedures-1625773> | UNVERIFIED | [AUH-BLD-010](../product/source/regulations/uae-1-abu-dhabi.md) |

### 10.2 What this closes among the open rows

| Row | Result |
| --- | --- |
| RP-02 | Partly: the exempt works are confirmed, the procedures of Administrative Decision 19 of 2023 are not reproduced |
| RP-04 | Open: no eight-hour cap in the text |
| UAE-2 (2026) | Amount and instrument named (Cabinet Resolution 21 of 2020); the 2026 season still wants confirmation |
| UAE-4 penalties | Open: no schedule for Decree 19 of 2025 |
| UAE-5 | Better instrument named (R2-01) |
| UAE-6 | Dubai and Abu Dhabi named (R2-02, R2-04) |
| UR-14 figures | Government summary only (R2-21) |
| UR-19 | Interval named (R2-07) |
| RP-28 | Named, computed day (R2-23) |
| RP-35 | Mostly closed (R2-25); the bank approval and the 28 February date are not stated |
| RP-36 | Open: secondary source only |
| RP-07, RP-10, RP-12, RP-13, RP-19, RP-22, RP-30, RP-31, TR-2, UR-12, V-6, V-7, C-7 and the other tax rows | Open |

### 10.3 Accuracy still open inside the reference

Recorded so that nobody picks a value silently: hoist examination 6 or 12 months; DDA permit and DM permit differ by zone; Ras Al Khaimah decision times (R2-14); the demolition consultant threshold (G+7 or G+12); housing 8 or 10 people per room.
