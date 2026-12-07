# Owner view of progress, delay, variation and deviation on UAE projects

Research note for owner instruction L-045. It extends `docs/product/research/uae-project-lifecycle.md` (section 2.4 on contract forms is not repeated) and checks `docs/product/modules/03-planning-progress-and-meetings.md` and `05-commercial-and-contracts.md` on origin/main. Researched 2026-12-07. Nothing in the repository was changed.

How to read the labels:

- **Official** means the text of UAE legislation read on the official portal, or a government page.
- **Industry source** means a law-firm, consultancy or professional-body briefing. It is used for practice, never as the stated source of a rule.
- **UNVERIFIED** means no page was fetched that confirms it. The check is given in the last section.

## 1. Summary

- **Who sets the weekly timeline and the handover date.** The owner is right that the consultant's proposal is where the week-by-week timeline starts, and that the handover date is not random. There are three layers, and each has a different author:
  - The consultant's proposal and tender documents give stage durations and the time for completion. The owner signs that into the contract as the handover date.
  - After award, the contractor prepares and submits the detailed programme (the baseline). The Engineer, normally the consultant, reviews it and gives or withholds a notice of no-objection. The contractor does not own the handover date, and the consultant does not own the programme.
  - The contractual handover date moves only through an approved extension of time. Weekly look-aheads and updates then track progress against the baseline.
- **The owner's dashboard is the right target, but it needs a decision queue.** The consultant normally signs. Items that change money, time or the design basis reach the owner, and UAE law makes this the default for price changes (Section 4).
- **R1 gap.** Spec 05 puts variations and extension of time in R2. The owner's dashboard needs a variation and deviation register in R1, at least as records with an approval chain (Section 9).
- **Two corrections for the specs** (Section 7): the 2017 FIDIC fully detailed claim period, and the now-verifiable civil law article numbers.

## 2. Programme and handover

### 2.1 Who prepares and who approves the baseline programme

- **FIDIC 1999 and 2017, clause 8.3.** The contractor prepares and submits the programme. The Engineer's role is to review it, not to own it.
  - For 2017, the programme is defined as the detailed time programme prepared and submitted by the Contractor (sub-clause 1.1.67 as read by [Fenwick Elliott](https://www.fenwickelliott.com/?p=22850), industry source). It must use the software named in the Employer's Requirements, link activities logically, show float and critical paths, and come with a method statement. It is the programme for which the Engineer has given, or is deemed to have given, a Notice of No-objection.
  - For 1999, an industry commentary says the FIDIC guide gives the Engineer no power to approve or withhold approval of the programme, only to notify non-compliance. The source is a search result only (UNVERIFIED, fetch the 1999 text).
  - Neither edition lets a programme or progress report replace a formal notice of claim ([Clyde and Co, MENA perspective on the 2017 Red Book](https://www.clydeco.com/clyde/media/blogslibrary/brexit/Clyde__Co_-_FIDIC_Red_Book_2017_-_A_MENA_Perspective_FINAL.pdf), industry source).
- **UAE practice.** Contracts are often heavily amended with particular conditions ([Chambers, construction law 2026, UAE](https://chambers.com/practice-guides/guides/construction-law-2026/uae/law-and-practice), industry source). The same guide says the employer provides high-level documents and the contractor develops the detailed methodology and programme to meet the employer's timing. Abu Dhabi government projects use the Abu Dhabi Government Conditions of Contract, based on the 1999 Red and Yellow Books ([IBA, FIDIC around the world, December 2020](https://www.ibanet.org/article/ef0cb651-c035-4b9a-b293-167bc8c1d243), industry source). ADPIC has since issued a revised version for capital projects with an "elevated engineer's role" ([Abu Dhabi Media Office, 1 August 2024](https://www.mediaoffice.abudhabi/en/economy/abu-dhabi-projects-and-infrastructure-centre-implements-enhanced-construction-contract-models-for-capital-projects-in-the-emirate/), government). Programme acceptance wording in that form is UNVERIFIED.
- **Consultant's own schedule.** The consultant's fee proposal and its design-and-supervision schedule are a separate document from the contractor's programme. Federal law supports the split: an engineer is entitled to one fee for the design and bill of quantities and another for managing and supervising the work (new Civil Transactions Law, Art. 831, [official text](https://uaelegislation.gov.ae/en/legislations/4011)). A UAE-specific source describing the content of a typical proposal schedule was not found (UNVERIFIED, industry practice).

### 2.2 How the time for completion and handover date are fixed

- **By law.** A muqawala contract must state its subject, the method of performance, the period of completion and the price (Art. 813, [official text](https://uaelegislation.gov.ae/en/legislations/4011)). The contractor must complete within the agreed period (Art. 818(1), same source). So the handover date is a contract term, and the owner and the contractor are bound by it.
- **By the form.** Under FIDIC 2017 the Time for Completion is set out in the Contract Data (sub-clause 1.1.86, [Fenwick Elliott](https://www.fenwickelliott.com/?p=22850)). In the 1999 books it sits in the Appendix to Tender (UNVERIFIED, fetch the 1999 text).
- **Reconciling with the owner.** The owner's description matches the origin of the date: the consultant's stage durations and tender programme produce the figure that goes into the tender documents. The contractor then accepts it in its bid. The contract date moves only by an extension of time or a variation. The product should therefore hold the contract date, the current forecast and each adjustment as separate facts.

### 2.3 Weekly look-aheads, planned against actual, and S-curves

- No UAE-specific source for how these are used on site was found. They are standard progress-control practice and are UNVERIFIED as UAE rules.
- Evidence of use at the investor end: independent monitoring for banks and developers is delivered as monthly or bi-monthly construction progress reports plus programme review ([Knight Frank, Middle East construction project monitoring](https://content.knightfrank.com/resources/knightfrank.ae/pdf/me-construction-project-monitoring-sp.pdf), industry source).
- Regulated progress outputs exist for off-plan projects: in Dubai, escrow release follows the latest approved technical audit (DLD FAQ as recorded in spec 05, rule UAE-4, [Dubai Land Department FAQ](https://dubailand.gov.ae/en/frequently-asked-questions/); not re-fetched in this note).
- The specs already model these: planned and actual percent and the R1 physical S-curve (spec 03 R-14, R-15), look-ahead items (spec 03 section 4.3) and the owner's dashboard tiles (spec 03 section 8.3).

### 2.4 Monthly progress report and weekly meetings

- **Monthly report, FIDIC.** Sub-clause 4.21 (1999) lists the report contents, and one commentary says delivery is a condition of payment. For 2017 the matching sub-clause is 4.20, which also covers planned progress and measures to overcome delays ([search result summary, not fetched](https://www.fenwickelliott.com/sites/default/files/insight_july_2021.pdf)). The exact content list is UNVERIFIED, fetch the FIDIC text.
- **Monthly report, UAE sample.** A sample consultant contract (not UAE-specific) asks for a narrative monthly progress report and a separate monthly cost report with variation orders issued and anticipated and the estimated cost to complete. This is a search result only (UNVERIFIED).
- **Inspection reporting in Dubai.** A Dubai Municipality procedure was reported as requiring consultant inspection reports at least every two weeks through Dubai BPS, and reporting of any halt over three months. The page could not be read (UNVERIFIED, see Section 11).
- **Weekly meetings, FIDIC 2017.** Sub-clause 3.8: the Engineer can require attendance of the contractor's representative, other contractors, subcontractors and suppliers, keeps the records and supplies them to those present. Actions noted must be in accordance with the contract ([Fenwick Elliott, role of the Engineer](https://www.fenwickelliott.com/sites/default/files/the_role_of_the_engineer_in_fidic_contracts_-_fenwick_elliott.pdf), industry source). This supports "the consultant convenes and issues the minutes" as the common default.
- **Weekly meetings, UAE sites.** Who chairs and who issues the minutes varies by contract and project. No official source sets it. Spec 03 already lets each series name the chair and the minutes issuer (section 4.4), which is the right design.

## 3. Delays and extensions of time

### 3.1 Notice requirements and enforceability

- **Notice periods.**
  - FIDIC 1999 sub-clause 20.1: notice of a claim as soon as practicable and within 28 days of awareness, a fully detailed claim within 42 days, and the Engineer to respond within 42 days ([Fenwick Elliott on 20.1](https://www.fenwickelliott.com/research-insight/articles-papers/contract-issues/sub-clause-fidic-time-bar), industry source).
  - FIDIC 2017 sub-clause 20.2: the 28-day notice now binds both parties, and the fully detailed claim period is 84 days ([Clyde and Co](https://www.clydeco.com/clyde/media/blogslibrary/brexit/Clyde__Co_-_FIDIC_Red_Book_2017_-_A_MENA_Perspective_FINAL.pdf)). This is different from the 42 days in spec 05 section 5.6, which is the 1999 figure (see Section 7).
  - 2017 adds: a notice must be identified as a Notice in writing; the Engineer may waive a late notice or late detailed claim in extenuating circumstances; the time limit for a notice of dissatisfaction with a determination cannot be waived ([Fenwick Elliott on the 2017 time provisions](https://www.fenwickelliott.com/?p=22850) and [on the Engineer's role](https://www.fenwickelliott.com/sites/default/files/the_role_of_the_engineer_in_fidic_contracts_-_fenwick_elliott.pdf)).
  - A variation's time consequence in 2017 is handled inside the variation procedure, with no separate extension-of-time notice ([Clyde and Co](https://www.clydeco.com/clyde/media/blogslibrary/brexit/Clyde__Co_-_FIDIC_Red_Book_2017_-_A_MENA_Perspective_FINAL.pdf)).
- **UAE law default.** Even without FIDIC, the new Civil Transactions Law gives a notice duty in two places. Under Art. 816(3) the contractor must notify the employer immediately of defects in employer-supplied materials or other factors that hinder the work, and bears the consequences if it does not ([official text](https://uaelegislation.gov.ae/en/legislations/4011)). Under Art. 828(1), for a unit-price contract with a bill of quantities, the contractor must notify the employer of a needed excess over the estimated quantities and the expected increase, or its right to recover the excess lapses. Both notices go to the employer, not only the Engineer.
  - K&L Gates describes Art. 816(3) more widely as a general delay notice rule ([K&L Gates, 2026](https://www.klgates.com/The-Impact-of-the-New-Civil-Transactions-Law-on-Construction-Contracts-in-the-United-Arab-Emirates-3-9-2026), industry source). The official text limits it to employer-supplied materials and other hindering factors. This note follows the official text.
- **Are time bars enforceable?** The honest answer is "not predictably".
  - The contract is the law of the parties and may be amended only by agreement or on legal grounds (Art. 113(2)). Performance must follow the contract's content and good faith (Art. 221(1)). Abuse of rights is unlawful (Art. 106). All [official text](https://uaelegislation.gov.ae/en/legislations/4011).
  - Practitioners say a UAE onshore court or tribunal may refuse to treat a notice clause as a bar, citing the limitation rules of the old Civil Code ([IBA, FIDIC around the world](https://www.ibanet.org/article/ef0cb651-c035-4b9a-b293-167bc8c1d243)). The Dubai Court of Cassation has also applied a condition precedent strictly in a 1987-form case (Case 32/2019, same source, not read directly).
  - In the DIFC, the Court of Appeal enforced a time bar in Panther v Modern Executive Systems [2022] DIFC CA 016 and held that good faith did not override the clause ([CMS](https://cms.law/en/are/legal-updates/the-use-of-good-faith-arguments-in-time-bar-disputes), industry source). DIFC is a separate common-law jurisdiction.
  - Product consequence: record notices and their dates as facts, as spec 05 already does. Do not decide in the system whether a claim is barred.

### 3.2 Delay causes and who bears them

| Cause | FIDIC 1999 | FIDIC 2017 | Usual result |
| --- | --- | --- | --- |
| Employer or consultant caused (late design, late approvals, late access) | 8.4(e) (UNVERIFIED, text not fetched) | 8.5 | Time, and usually cost if the contract allows |
| Variation | 8.4(a) (UNVERIFIED) | Inside clause 13 procedure | Time and cost through the variation |
| Exceptionally adverse climatic conditions | 8.4(c) ([CMS](https://cms.law/en/are/legal-updates/adverse-weather-conditions-in-the-uae-what-can-be-claimed)) | 8.5(c), tied to Unforeseeable climatic data ([CMS](https://cms.law/en/are/legal-updates/adverse-weather-conditions-in-the-uae-what-can-be-claimed)) | Time only. No express cost entitlement in the 1999 book |
| Delay by public authorities | 8.5 (UNVERIFIED) | 8.6, now includes private utilities such as DEWA and Empower ([Clyde and Co](https://www.clydeco.com/clyde/media/blogslibrary/brexit/Clyde__Co_-_FIDIC_Red_Book_2017_-_A_MENA_Perspective_FINAL.pdf)) | Time, cost depending on amendments |
| Contractor or subcontractor caused | None | None | No relief. Delay damages apply (Art. 340 allows courts to reduce agreed damages, [official text](https://uaelegislation.gov.ae/en/legislations/4011)) |
| Force majeure | 19 | 18 (UNVERIFIED) | Time, not cost. A higher bar than weather ([FTI Consulting](https://www.fticonsulting.com/united-arab-emirates/insights/articles/managing-adverse-weather-uae), industry source) |

- **Concurrent delay.** The 2017 book leaves concurrent delay to the particular conditions ([Fenwick Elliott](https://www.fenwickelliott.com/?p=22850)). Onshore tribunals are likely to apportion using the general rules on shared liability, for example Art. 253 of the new law ([official text](https://uaelegislation.gov.ae/en/legislations/4011), and [Chambers](https://chambers.com/practice-guides/guides/construction-law-2026/uae/law-and-practice)).
- **Heavy rain in the UAE.**
  - The test is "exceptionally adverse" against climatic data. For 2017 that means Unforeseeable having regard to climatic data made available by the Employer or published for the Site's location ([CMS](https://cms.law/en/are/legal-updates/adverse-weather-conditions-in-the-uae-what-can-be-claimed)). The Dubai Court of Cassation described force majeure weather as exceptionally poor, unexpected and unavoidable (No. 443/98, same source, not read directly).
  - On 16 April 2024 the UAE had what was described as the largest rainfall since climate recording began in 1949 ([FTI Consulting](https://www.fticonsulting.com/united-arab-emirates/insights/articles/managing-adverse-weather-uae)). Commentators say that event would likely meet the threshold, but ordinary heavy rain does not by itself qualify. No court decision on 2024 flood claims was found.
  - Evidence matters: contemporaneous site records and weather observations. Spec 05 section 6.5 already reads weather days from daily site reports.
  - Many UAE contracts amend or delete the weather clause, so the contract wording decides ([CMS](https://cms.law/en/are/legal-updates/adverse-weather-conditions-in-the-uae-what-can-be-claimed)).

### 3.3 UAE law on muqawala: which law applies now

- **Law.** Federal Decree-Law No. 25 of 2025 (the new Civil Transactions Law) replaced Federal Law No. 5 of 1985. The repository's earlier verification records it as issued 1 October 2025 and in force from 1 June 2026 (`docs/product/research/regulatory-verifications.md`, item 1, citing the [official portal](https://uaelegislation.gov.ae/en/legislations/4011)). The official text carries a non-retroactivity rule (Art. 4(1)), so facts and transactions before the date stay under the old law ([IBA, July 2026](https://www.ibanet.org/country-updates-clint-july-2026-uae), industry source). Whether a contract signed before 1 June 2026 but performed after is governed by the old or the new articles is a legal question (UNVERIFIED, counsel).
- **Muqawala provisions, read on the official text.** Arts. 812 to 839, with article numbers in the right-hand column below.

| Topic | New article (official text) | Old Civil Code article (industry source) |
| --- | --- | --- |
| Definition and required terms, including period of completion | 812, 813 | not checked |
| Completion within agreed period; employer's remedies for defective or late work | 818 | 877 ([Chambers](https://chambers.com/practice-guides/guides/construction-law-2026/uae/law-and-practice)) |
| Joint ten-year liability of engineer and contractor, from handover | 821 | 880 |
| Clauses excluding or limiting that liability are void | 823 | not checked |
| Unit-price contract: notice of excess quantities | 828 | not checked |
| Lump sum: no price increase for cost rises; none for design changes unless employer fault or agreed and authorised | 829(1), 829(2) | 887 |
| Court may rebalance for exceptional general circumstances, including extending time and adjusting price | 829(3) | general doctrine in 249 |
| Employer may terminate for convenience at any time, compensating costs and lost profit (court can reduce the profit) | 836 | not checked |
| Subcontractor cannot claim against employer unless referred by the contractor | 833 | 891 |
| Agreed damages: court may reduce if excessive or partly performed | 340 (general part) | 390 |
| Good faith in performance | 221(1) | 246(1) |
| Exceptional circumstances (general) | 224 | 249 |

- **Standard forms.** Art. 221(3) says that in contracts prepared on standard forms, conditions added to the form prevail over the original conditions, unless the law forbids. That matches FIDIC practice: particular conditions override the general conditions ([official text](https://uaelegislation.gov.ae/en/legislations/4011)).
- **Weather and price.** Art. 829(3) is the statutory hook for a court to extend time and adjust price after an exceptional general event, though only a court can order it ([IBA, July 2026](https://www.ibanet.org/country-updates-clint-july-2026-uae), industry source).

## 4. Variations

### 4.1 Instruction against contractor proposal, and valuation

- **Variation by instruction (FIDIC 2017, 13.3.1).** The Engineer instructs. The contractor then must submit particulars: the work, resources and methods; a programme for the variation; a proposal to change the Time for Completion; a proposal to change the Contract Price with support; and any time-related costs. Clyde and Co says this is the most common route in the Gulf.
- **Variation by Request for Proposal (13.3.2).** The Engineer asks for a proposal first. FIDIC 2017 also lets the Engineer ask for proposals to avoid or reduce the effect of an advance-warning event under 8.4 ([Fenwick Elliott](https://www.fenwickelliott.com/sites/default/files/the_role_of_the_engineer_in_fidic_contracts_-_fenwick_elliott.pdf)).
- **Value engineering (1999 13.2).** The contractor may propose a change that cuts cost or improves value, and does not need to be instructed. The text was not fetched (UNVERIFIED).
- **Contractor-initiated change (1999 13.1).** In the 1999 books the contractor may propose, but only the Engineer instructs (UNVERIFIED).
- **Valuation.** If no rate applies, the Engineer agrees or determines. Under UAE law, where the contract gives no method, a court may allow "fair reimbursement" of work done, generally direct cost: old Civil Code Arts. 885 and 888 per the [Chambers practice guide](https://chambers.com/practice-guides/guides/construction-law-2026/uae/law-and-practice). The new article numbers were not checked (UNVERIFIED).
- **Quantity growth.** In 2017 the contractor has an express right to time if estimated quantities increase by more than 10% and this causes delay ([Clyde and Co](https://www.clydeco.com/clyde/media/blogslibrary/brexit/Clyde__Co_-_FIDIC_Red_Book_2017_-_A_MENA_Perspective_FINAL.pdf)).

### 4.2 The Engineer's authority and the owner's approval

- **FIDIC default.** In 2017 the Employer may not require the Engineer to obtain consent before a determination, and where the particular conditions list powers needing consent, the consent is deemed given when the Engineer acts ([Fenwick Elliott](https://www.fenwickelliott.com/sites/default/files/the_role_of_the_engineer_in_fidic_contracts_-_fenwick_elliott.pdf)). Clyde and Co calls the ban on consent before determinations "contrary to common practice in the Gulf and likely to be amended".
- **In UAE contracts.** Developer and government contracts commonly reverse this by particular conditions: the Engineer may not instruct a variation above a stated value, or any variation, without the Employer's prior written approval. I found no UAE source that gives a typical value or the wording (UNVERIFIED, industry practice). A 2007 report described the Dubai Municipality standard conditions as requiring the Engineer to obtain prior Employer approval, which would invert the FIDIC default; the page could not be fetched (UNVERIFIED, see Section 11).
- **Statutory support for owner approval.** For a lump-sum contract, Art. 829(2) denies price increases for design changes unless the employer's fault or the change was made by the employer's authorisation with agreement on the increase ([official text](https://uaelegislation.gov.ae/en/legislations/4011)). So the owner's authorisation is the legal default for price, which is why the owner sees variations.
- **Government clients.** Reports say Dubai government departments may increase stated quantities by up to 30% of the original price without a price increase (Law No. 6 of 1997, [Chambers](https://chambers.com/articles/everything-you-need-to-know-about-fidic-contract-in-the-uae), not verified at the official source, UNVERIFIED). Abu Dhabi government forms rest on Law No. 21 of 2006 and Executive Chairman's Decision No. 1 of 2007 ([IBA](https://www.ibanet.org/article/ef0cb651-c035-4b9a-b293-167bc8c1d243)).

### 4.3 How variations and claims reach the owner

- A typical path: a potential variation or advance warning is raised, the Engineer instructs or requests a proposal, the contractor prices it, the consultant's quantity surveyor assesses it, and the owner approves above its threshold. Spec 05 section 5.5 has exactly this chain (Approved or Rejected by the developer, with value-threshold steps).
- Typical approval thresholds are set in each contract or by the owner's internal delegation of authority. No UAE reference was found (UNVERIFIED, so spec 05 correctly treats thresholds as tenant configuration).
- The variation log is the register the owner reads: reference, cause, cost and time claimed, assessed, approved, status. A commonly used consultant-contract wording asks for both issued and anticipated variations in the monthly cost report (sample contract, not UAE-specific, UNVERIFIED).

## 5. Specification deviations

- **Substitution or alternative material.** The contractor submits a material submittal naming an equal or alternative product with a compliance statement. Spec 02 already has submittals with review codes A to D (section 4). No UAE source describes a standard substitution procedure, so the process is UNVERIFIED as industry practice.
- **"Approved as noted" or "approved with comments".** Each comment becomes an action, and the contractor must incorporate it before resubmitting. This is the L-041 resubmission gate in the specs, not a legal rule.
- **Technical queries.** These are requests for information (RFIs) in spec 02, with cost and time impact flags.
- **NCRs.** A work item that does not match the specification is an NCR. The disposition "use as is" is a deviation accepted by the consultant (spec 04 NCR fields).
- **Which deviations the owner should see.** Practice, UNVERIFIED as UAE rule:
  - a changed material, brand or system that affects performance, durability or the value the owner paid for;
  - a "use as is" NCR on a structural or life-safety element;
  - any deviation with a cost or time effect, which should convert to a variation.
- **How the owner normally learns.** Today: through the weekly meeting minutes, the monthly report, or a request from the consultant. In the app the owner would see a deviation log filtered by cost, time or performance flags. The consultant signs routine deviations, and the owner approves those the contract reserves.
- **Legal note.** Art. 821 and Art. 823 make the contractor and engineer jointly liable for ten years from handover, and void any clause excusing that liability ([official text](https://uaelegislation.gov.ae/en/legislations/4011)). A recorded, signed deviation is therefore evidence for the handover file.

## 6. What an investor normally receives

- Independent monitoring for lenders and developers is delivered as an initial audit, monthly or bi-monthly progress reports, interim payment certificate verification, contract and programme review, and a practical completion report ([Knight Frank](https://content.knightfrank.com/resources/knightfrank.ae/pdf/me-construction-project-monitoring-sp.pdf), industry source).
- In a developer-led project the consultant sends a monthly report to the owner. Typical content (UNVERIFIED as a UAE-standard list): progress against programme, photos, delays by party, variation and claims log, cost to date, deviation or NCR summary, inspection and authority results, HSE statistics, authority approval status and handover readiness.
- **Who signs what.** The Engineer certifies progress, payment and the assessment of variations and extensions. The owner approves above its threshold. For off-plan projects regulators add their own sign-offs, such as the technical report for escrow release in Dubai and Abu Dhabi (spec 05, UAE-4 and UAE-6).

## 7. Reconciling with the owner's statements, and corrections to the specs

| Owner statement | What the sources show | Action |
| --- | --- | --- |
| The consultant's proposal gives the weekly timeline that sets the handover date | The consultant's proposal and tender documents give the stage durations and the time for completion. The week-by-week site programme is submitted by the contractor after award, with the Engineer reviewing it | Model three layers: consultant stage plan (reference), contract date, contractor baseline |
| The consultant signs, the client approves some items | Matches FIDIC with employer-consent particular conditions and Art. 829(2) for price | Make the signing and approval rules contract terms |
| Heavy rain stops work and causes variations | Rain relief is usually time only under FIDIC and needs "exceptionally adverse" weather. Cost needs another basis, such as an amended clause | Keep delay, extension and variation as separate linked records |

Corrections for the specs:

- **Spec 05 section 5.6 and rule UAE-13.** The 2017 detailed claim period is 84 days. The 28 and 42 day pair is the 1999 pattern ([Clyde and Co](https://www.clydeco.com/clyde/media/blogslibrary/brexit/Clyde__Co_-_FIDIC_Red_Book_2017_-_A_MENA_Perspective_FINAL.pdf), [Fenwick Elliott](https://www.fenwickelliott.com/research-insight/articles-papers/contract-issues/sub-clause-fidic-time-bar)). The periods should stay contract data.
- **Spec 05 section 7, UAE-10 and UAE-12.** The new law's article numbers are now readable on the [official portal](https://uaelegislation.gov.ae/en/legislations/4011). The agreed-damages rule is Art. 340, and the muqawala articles are listed in Section 3.3.

## 8. Data the owner dashboard needs

Money sensitivity: **Time only** means no money. **Main-contract money** is visible to the owner and the consultant. **Subcontract money** is never shown to the owner or consultant (L-039).

| Item | Source record | Who produces it | Update frequency | Money sensitivity |
| --- | --- | --- | --- | --- |
| Contract handover date and current forecast | Contract term, milestone | Consultant (contract set-up), planner | On change; forecast weekly | Time only |
| Progress against handover (planned against actual percent, S-curve) | `progress_entry`, `progress_verification`, planned curve (spec 03) | Contractor claims, consultant certifies | Daily to weekly | Time only |
| Baseline programme and look-ahead | Schedule version (R2), `look_ahead_item` | Contractor, consultant no-objection | On submission; weekly | Time only |
| Delays and who caused them | `delay_event` (cause party, days) | Contractor planner, site engineer | On event; weekly | Time only |
| Extension of time claims and decisions | `eot_claim` (spec 05) | Contractor, assessed by consultant, decided by owner | On event | Main-contract money (cost claimed) |
| Subcontractor delays | `delay_event` with cause party subcontractor | Contractor | On event | Time only. Amounts hidden |
| Variation log with status | `potential_variation`, `variation_instruction`, `variation_order` | Contractor, consultant, owner | On event | Main-contract money |
| Items awaiting owner decision | Approval engine inbox | System from workflows | Live | Mixed, by item |
| Latest weekly meeting minutes and flagged decisions | `minutes_version`, `decision` | Minutes issuer (chair or consultant) | Weekly | Time only |
| Current issues and blockers | Open RFIs, NCRs, cross-party blockers | Site teams | Live | Time only |
| Specification deviations | Material submittal codes, NCR "use as is", substitution requests | Contractor, consultant | On event | Cost effect: main-contract money |
| Inspection results | `wir`, MIR, NCR | Consultant, authority reports uploaded by main contractor | Per inspection | Time only |
| Authority approvals and NOCs | `permit`, `permit_submission` | Main contractor uploads | On event | Time only |
| Handover readiness and countdown | Handover prerequisites (spec 04) | Consultant, contractor | Weekly | Time only |
| Certified cost, cash flow (R2) | IPC, cash-flow forecast | Contractor QS, consultant certifies | Monthly | Main-contract money |
| Subcontract amounts | Subcontract records | Contractor | Not shown | Subcontract money. Hidden by L-039 |

## 9. R1 boundary

**Needed in R1 for the owner dashboard:**

- **Variation register.** One record per potential variation, instruction and order, with cause, description, estimated cost and time at main-contract level, status, and links to the instruction, RFI or meeting decision that prompted it.
- **Approval chain.** Contractor, consultant assessment, owner decision, with a threshold setting so the owner sees only what the contract reserves. This uses the approval engine from spec 01.
- **Link to delay and extension of time.** Each variation or delay event can point to a delay event and show days claimed, days assessed and the decision. A minimal handover-date ledger records the contract date, each approved adjustment, and the forecast.
- **Notice records.** A contract notice with date served, who it was served on (Engineer and employer), and the clause entered by the user.
- **Deviation register.** Substitution and deviation requests with a decision, an owner-visibility flag, and a link to a variation if cost or time changes.
- **Dashboard tiles.** All items in Section 8 except certified cost and cash flow.

**Can wait for R2:**

- Valuation of approved variations into interim payment certificates.
- Cost build-up, prolongation and overhead formulas (spec 05 section 6.5).
- Fragnet analysis and revised baselines created from an approved extension of time.
- Bond and insurance endorsement checks after an extension.
- Financial S-curve and cash-flow forecast.

## 10. Implications for the app

| # | Finding | Spec module | Status |
| --- | --- | --- | --- |
| 1 | The owner needs a variation register in R1, but spec 05 assigns variations and extension of time to R2 | 05 sections 2 and 5.5 | Gap for R1. Covered for R2 (section 5.5) |
| 2 | Owner approval above a threshold, and approval of potential variations before the contractor prices them | 05 section 3.2 (value threshold), 5.5 | Partly covered. A contract-level Engineer authority limit was not found |
| 3 | Statutory basis for owner authorisation of price changes (Art. 829(2)) and employer-directed notices (Arts. 816(3), 828(1)) | 05 section 4 `contract_notice` | Partly covered. Record who the notice was served on, including the employer |
| 4 | The 2017 detailed claim period is 84 days, not 42 | 05 section 5.6, UAE-13 | Gap (text correction) |
| 5 | Three layers for time: consultant stage plan, contract completion date, contractor baseline | 03 sections 4.3 and 5.6 | Partly covered. R1 has milestones and planned dates. Baselines are R2. Contract date ledger is not specified |
| 6 | Delay cause classes: owner, consultant, contractor, subcontractor, authority (including private utilities), neutral weather, force majeure | 03 section 4.3 `delay_event` | Partly covered. The category list was not checked for authority and neutral classes |
| 7 | Weather evidence for exceptionally adverse conditions | 05 section 6.5, port P-11 | Covered (R2) |
| 8 | Weekly meeting chair and minutes issuer set per series; owner approver for contractual decisions | 03 sections 4.4, 5.2 and 8.4 | Covered |
| 9 | Owner dashboard: progress against handover, delays, latest minutes, items to approve | 03 section 8.3, 04 section 1 | Partly covered. No "latest minutes" or "decisions awaiting owner" tile named |
| 10 | Deviation register and owner-visible deviation log | 02 submittals A to D, 04 NCR disposition | Gap as a named record. Covered in parts |
| 11 | Programme acceptance wording: "no-objection" and a deemed no-objection timer | 03 section 5.6 | Partly covered. The spec says "Accepted by consultant" |
| 12 | Subcontract money hidden, subcontractor delay visible | 05 section 3.3, 03 `delay_event` | Covered (L-039) |
| 13 | Official article numbers for the new law available to replace commentary | 05 section 7, UAE-10, UAE-12 | Partly covered. Update the rule table |
| 14 | Authority approvals as mandatory referenced documents | 02 permits (BP-3.2) | Covered |
| 15 | Contract-form attribute decides Engineer authority and 2017 or 1999 periods | Lifecycle research section 7.1 | Gap until added to contract terms |

## 11. Pages to verify in a real browser

- [Dubai Municipality G.C.C. 1999 conditions of contract](https://www.dm.gov.ae/wp-content/uploads/2022/05/G.C.C.-1999-CONDITIONS-OF-CONTRACT-FOR-WORKS-OF-CIVIL-ENGINEERING-CONSTRUCTION.pdf): returned only the home page. Check Engineer authority, programme, extension of time, variations.
- [Dubai Municipality periodic inspection procedure](https://www.dm.gov.ae/wp-content/uploads/2024/11/11-6-1-The-periodical-inspection-and-reviewing-of-the-building-sites.pdf): same. Check the two-weekly report and halt reporting.
- [Zawya, FIDIC in the Middle East (2007)](https://www.zawya.com/en/business/fidic-in-the-middle-east-m8rgdyvf): HTTP 400. Check Dubai Municipality's Engineer approval rule and the Law No. 6 of 1997 30% figure.
- [Abu Dhabi Government Conditions of Contract 2023, Employer Design (gazette)](https://abudhabi.gov.ae/-/media/sites/adgov/gazettes/2023/ar/10th-2nd-edition-arabic-2023.ashx): not fetched. Check programme acceptance, variation authority and notice periods.
- [Dubai Legislation Portal, Law No. 8 of 2007](https://dlp.dubai.gov.ae/Legislation%20Reference/2007/Law%20No.%20(8)%20of%202007.html): not fetched. Check progress certification and withdrawal conditions.
- [uaelegislation.gov.ae, Civil Transactions Law](https://uaelegislation.gov.ae/en/legislations/4011): a direct download returned 403, but the page was read through a browser-based fetch. Re-check the transitional rules and the issue and effective dates in the metadata.
- [Tamimi, conditions precedent in construction claims](https://www.tamimi.com/law-update/june-july-2021/articles/conditions-precedent-in-construction-claims-traps-for-the-unwary/): returned a redirect. Check the UAE cases on time bars.
- [FIDIC 2017 Red Book page](https://fidic.org/books/construction-contract-2nd-ed-2017-red-book): only a stub was returned. The contract text is sold, so check clauses 3.1, 4.20, 8.3 to 8.5, 13 and 20.2 on a licensed copy.
- National Center of Meteorology rainfall records (site not fetched): check what climatic data a dashboard could cite as the weather basis.

## 12. Sources

Official:

- [Federal Decree-Law promulgating the Civil Transactions Law (Decree-Law No. 25 of 2025), official portal](https://uaelegislation.gov.ae/en/legislations/4011). Read through a browser-based fetch. Arts. 4, 106, 113, 221, 224, 236, 253, 340, 812 to 838 were read.
- [Abu Dhabi Media Office on the ADPIC general conditions, 1 August 2024](https://www.mediaoffice.abudhabi/en/economy/abu-dhabi-projects-and-infrastructure-centre-implements-enhanced-construction-contract-models-for-capital-projects-in-the-emirate/).
- [FIDIC, which FIDIC contract should I use](https://fidic.org/bookshop/about-bookshop/which-fidic-contract-should-i-use) (the 1999 suite description).
- [Dubai Land Department FAQ](https://dubailand.gov.ae/en/frequently-asked-questions/), cited from spec 05 rule UAE-4 and not re-fetched here.

Industry sources:

- [Clyde and Co, FIDIC Red Book 2017, a MENA perspective](https://www.clydeco.com/clyde/media/blogslibrary/brexit/Clyde__Co_-_FIDIC_Red_Book_2017_-_A_MENA_Perspective_FINAL.pdf).
- [Fenwick Elliott, role of the Engineer in FIDIC 2017](https://www.fenwickelliott.com/sites/default/files/the_role_of_the_engineer_in_fidic_contracts_-_fenwick_elliott.pdf).
- [Fenwick Elliott, how the 2017 FIDIC deals with time](https://www.fenwickelliott.com/?p=22850).
- [Fenwick Elliott, sub-clause 20.1 time bar under common and civil law](https://www.fenwickelliott.com/research-insight/articles-papers/contract-issues/sub-clause-fidic-time-bar).
- [IBA, FIDIC around the world, December 2020 (UAE section)](https://www.ibanet.org/article/ef0cb651-c035-4b9a-b293-167bc8c1d243).
- [IBA, Construction Law International, July 2026, UAE](https://www.ibanet.org/country-updates-clint-july-2026-uae).
- [K&L Gates, impact of the new Civil Transactions Law on construction contracts](https://www.klgates.com/The-Impact-of-the-New-Civil-Transactions-Law-on-Construction-Contracts-in-the-United-Arab-Emirates-3-9-2026).
- [Chambers, construction law 2026, UAE](https://chambers.com/practice-guides/guides/construction-law-2026/uae/law-and-practice).
- [Chambers, everything you need to know about FIDIC in the UAE](https://chambers.com/articles/everything-you-need-to-know-about-fidic-contract-in-the-uae).
- [CMS, adverse weather conditions in the UAE](https://cms.law/en/are/legal-updates/adverse-weather-conditions-in-the-uae-what-can-be-claimed).
- [CMS, good faith arguments in time-bar disputes](https://cms.law/en/are/legal-updates/the-use-of-good-faith-arguments-in-time-bar-disputes).
- [FTI Consulting, managing adverse weather in the UAE](https://www.fticonsulting.com/united-arab-emirates/insights/articles/managing-adverse-weather-uae).
- [Knight Frank, Middle East construction project monitoring](https://content.knightfrank.com/resources/knightfrank.ae/pdf/me-construction-project-monitoring-sp.pdf).

## 13. Claims marked UNVERIFIED

| Claim | How to check |
| --- | --- |
| FIDIC 1999 clauses 3.1, 8.3, 8.4(a), (c), (e), 13.1, 13.2 and 4.21 wording, including the 28 and 21 day programme periods | Read the licensed 1999 Red Book |
| FIDIC 2017 clauses 4.20, 8.5, 18 and 13.3 numbering beyond what the commentaries state | Read the licensed 2017 Red Book |
| Time for Completion sits in the Appendix to Tender in the 1999 books | 1999 Red Book |
| Dubai Municipality standard conditions require prior Employer approval for the Engineer | Dubai Municipality G.C.C. document (Section 11) |
| Dubai government departments may increase quantities by up to 30% (Law No. 6 of 1997) | Dubai Legislation Portal |
| Dubai Municipality requires two-weekly inspection reports through Dubai BPS | Dubai Municipality procedure (Section 11) |
| Programme acceptance, variation authority and notice periods in the Abu Dhabi forms | ADGCC 2023 and the revised ADPIC version |
| Typical employer approval thresholds for variations in UAE developer contracts | Project Particular Conditions and owner delegation of authority |
| How the weekly look-ahead, planned-against-actual and S-curve are used on UAE sites | Interview a UAE planner or consultant; no source found |
| Who chairs and who issues weekly meeting minutes in UAE practice | Sample contracts and the consultant's scope of services |
| Typical content list of a consultant's monthly report to the owner | Sample UAE consultant agreements |
| The consultant's proposal contains the week-by-week timeline | Sample UAE consultant proposals |
| Whether a contract signed before 1 June 2026 is governed by old or new law articles | UAE counsel |
| Old Civil Code article numbers in the Section 3.3 table (877, 880, 887, 891, 390, 246, 249, 885, 888) | Old law English text at the official portal |
| Dubai Court of Cassation Cases 443/98 and 32/2019, and Panther v MESC, read only through commentary | Read the judgments |
| Pay-when-paid enforceability | Not researched here. See spec 05, UAE-11 |
