# Gap analysis: one tower in Dubai, from appointment to completion

**Status:** accepted by the leader, 23 December 2026. U-101 to U-106 join R1 (U-106: record and decision only). U-107 comes forward to R2 for the systems whose test an authority wants to see. The releases of U-108 to U-112 stay proposals.

The question is the owner's: can the client, the consultant and the main contractor each get the whole picture from the system, without a phone call or an email to another party? Subcontractors have no login (L-061), so the main contractor acts for them.

## 1. Method and how to read this

The walk follows a high-rise in Dubai in the order things happen. For each step it asks what each party asks somebody today, and which record of the product answers it. The design text was checked before anything was called a gap.

| Mark | Meaning |
| --- | --- |
| **Built** | On `main` as of the handover of 23 December (an API, a screen, or both; a screen may still be missing) |
| **Designed** | A design or an accepted spec covers it, and it is not built yet |
| **Partly** | A record exists, and part of the question stays open |
| **Missing** | No record answers it |

Design short names: `DC` is `docs/design/02-document-control.md`, `MT` is `03-meetings-and-daily-logs.md`, `QA` is `04-quality.md`, `AA` is `authority-approvals-and-inspections.md`, `VD` is `variations-and-deviations.md`, `TN` is `tender.md`, `HO` is `handover-and-taking-over.md`, `DB` is `dashboards-and-reports.md`, `SAS` is `specified-against-submitted.md` (new, in the same pull request).

**Facts and judgement.** Section 2 holds the facts and their sources. The questions, the priorities and the releases are judgement, from general practice on such projects. They are not verified by a UAE practitioner.

## 2. Facts found

| # | Fact | Source |
| --- | --- | --- |
| F-1 | Dubai's Law No. 7 of 2025 on contracting activities forbids subcontracting without prior approval, and was due in force on 8 January 2026. The approval procedure for each subcontract was not published when the commentary read here was written | [Dubai Media Office](https://mediaoffice.ae/en/news/2025/july/12-07/mohammed-bin-rashid-contracting-activities-law), [Clyde & Co](https://www.clydeco.com/en/insights/2025/07/dubais-new-contracting-law) (law firm) |
| F-2 | The same commentary reports that contractors keep contracts, plans and records for at least ten years | [Clyde & Co](https://www.clydeco.com/en/insights/2025/07/dubais-new-contracting-law) (law firm) |
| F-3 | A completion certificate in a Dubai Development Authority area asks for: a Civil Defence certificate, an approved traffic study, the main consultant's compliance certificate, sewerage connection approval, the owner's NOC, SIRA approval of the CCTV design (not for villas), an accepted third-party building survey, structural completion inspection, land demarcation, and all major comments closed | [DDA](https://dda.gov.ae/en/planning-development/construction/inspections-completions/building-completion-certificate) |
| F-4 | The telecom provider du asks for a design NOC, then construction and material NOCs; its site inspection is requested when about 70 per cent of the telecom work is done; rooms are handed over at least six weeks before service; a building NOC is valid twelve months | [du](https://www.du.ae/no-objection-certificate) |
| F-5 | DEWA issues a building NOC and design approval for electricity through one application, with a load schedule and a low-voltage drawing, and may require a substation approval | [DEWA](https://www.dewa.gov.ae/en/builder/electricity-network-services/getting-electricity-connection) |
| F-6 | Dubai Municipality's central laboratory runs product certification, mandatory for some construction products | [Dubai Municipality](https://www.dm.gov.ae/municipality-business/product-certification/) |
| F-7 | Fire and life-safety products need a UAE Civil Defence certificate or listing | [UL, eligibility requirements](https://www.ul.com/sites/default/files/2019-04/1-UAE-Civil-Defence-CoC-Eligibility-Requirements-Rev-10.pdf) (certification body, 2019) |
| F-8 | DEWA publishes lists of approved contractors for 11 kV substations | [DEWA](https://dewa.gov.ae/en/builder/useful-tools/Approved-Distribution-11KV-Substation) |
| F-9 | Dubai's Law No. 3 of 2026 on building quality and safety makes the owner obtain a certificate after completion and renew it | [Dubai Media Office](https://mediaoffice.ae/en/news/2026/march/10-03/mohammed-bin-rashid). The official text did not load |

No official Dubai publication was found that sets a consultant's review days, a form of compliance statement, or a form of submittal register. Those come from the contract and the project specification.

## 3. Walk-through by party

The steps are: A appointment, B design, C authority design approvals, D specification and bill of quantities, E tender and award, F mobilisation and baseline, G shop drawings and materials, H procurement and deliveries, I structure, services and finishes, J variations, payments and claims, K testing, commissioning and authority inspections, L snagging, handover and completion.

### 3.1 Client

| Step | What the client asks today | Where the product answers | Status |
| --- | --- | --- | --- |
| A | Who is appointed, with which contract and dates? | Participants, contract register, responsibility matrix | Built |
| B | Where is the design now, which stage, what is waiting for my approval? | Drawing register; client decisions design; no record of a design stage submission with the client's approval of it | Partly (U-110) |
| B | What did I approve and ask to change at concept and schematic? | Client decisions design, meetings minutes | Partly (U-110) |
| C | Which approvals and NOCs are obtained, which are stuck, with whom? | `AA` gates and permits | Designed (rule data built) |
| D | Which makes and grades did the consultant specify for the things I care about? | Specification documents only | Missing (U-101) |
| E | Who was asked to tender, who won, why? | `TN` | Designed (subcontract tender built) |
| F | What is the agreed programme and are we on it? | Planned progress, live overview | Partly (P6 import and schedule are R2) |
| F | Has the contractor given everything due at the start (bond, insurance, programme, plans)? | Contract dates; insurance and bonds are R2 | Partly (U-102, U-108) |
| G | Are the lifts, the facade and the kitchen materials chosen and approved? | Submittals with status; no list of what is still to be submitted | Partly (U-102) |
| G | Is what was approved what I was sold? | Deviation register, sample gallery, material samples | Designed; comparison with the specification is Missing (U-101) |
| H | Is anything late from the factory that will delay handover? | Delivery log; order-by planner U-74 (R2) | Partly |
| I | What is the progress today, and what is blocking it? | Live overview, blockers, daily report, photos | Built (progress, blockers); daily report Designed |
| I | What is wrong on site and is it being fixed? | NCR, inspections, weekly report | Designed |
| J | What variations are coming, at what time and cost effect? | `VD`, `DB` | Designed |
| J | Where is the contractor's payment claim, how late is it? (no amounts, L-062) | Payment tracker (L-061) | Designed |
| J | Is there a delay claim, and what causes it? | `VD` EOT record, delay events | Designed |
| K | Have the systems been tested, and did they pass? | `HO` takes certificate documents only; test records are R4 | Partly (U-107) |
| L | Can we get the completion certificate, what is still missing? | `HO` readiness meter, `AA` completion gate | Designed |
| L | Do I have every warranty, manual and as-built? | `HO` checklist; automatic collection is U-56 (R2) | Designed |

### 3.2 Consultant

| Step | What the consultant asks today | Where the product answers | Status |
| --- | --- | --- | --- |
| A | What is my scope, and who represents each party? | Contract register, responsibility matrix, directory | Built |
| B | Which design deliverables are due this stage, and what did the client accept? | Drawing register only | Partly (U-110) |
| C | What did the authority comment on, and who must answer? | `AA` review comments, actions | Designed |
| D | Where do I record the requirements and accepted makers so that I can check submissions against them? | None; specification sections are only headings | Missing (U-101) |
| E | What did bidders ask, and what addenda went out? | `TN` clarifications and addenda | Designed |
| F | Has the contractor submitted programme, HSE plan, quality plan, logistics plan and method statements, and are they accepted? | Method statements and RAMS as submittals; the other plans have no kind | Partly (U-108) |
| F | Who is the contractor's project team, and are they acceptable? | Staff documents; no approval of key staff | Missing (U-108) |
| F | Which subcontractors and suppliers does the contractor propose, and may I approve them? | Record-only participants; no approval record (F-1) | Missing (U-106) |
| F | What will be submitted to me, when, and how long do I have? | No planned register | Missing (U-102) |
| G | Which submittals wait for me and which are overdue? | Workflow steps and timers; no review due date is set on a submittal yet (handover) | Partly (U-103) |
| G | What did the specification require for this system, and does this submission meet it? | `DC` baseline links develop or supersede a clause; no requirement data or comparison | Missing (U-101) |
| G | Has this comment been answered in the next revision? | Review actions and gate (U-46) | Designed |
| G | When must the contractor send the corrected revision? | No date can be set | Missing (U-103) |
| G | Who saw my answer, and when did it reach the subcontractor? | Transmittals and receipts; a record-only subcontractor has no login | Partly (U-104) |
| H | Was the equipment tested at the factory, and do I need to witness it? | None | Missing (U-109) |
| H | Did the delivered material match the approved one? | MIR against the approved MAS | Designed |
| I | Is there an inspection to attend tomorrow? | WIR booking, calendar | Designed |
| I | Are openings and sleeves agreed before the pour? | Shop drawings; no coordination or builder's work check on the pour card | Partly (U-111) |
| I | Is the mock-up approved as the standard for the rest? | Sample gallery for materials; no record of a built mock-up | Missing (U-112) |
| I | I asked for it in the meeting and will check it on Tuesday: was it done? | Actions with a due date; no check day and no flag | Partly (U-105) |
| J | What has the contractor claimed, and what evidence supports it? | `VD`, daily reports, delay events | Designed |
| K | Has the Civil Defence test been done, and what was witnessed? | Authority inspections; system tests R4 | Partly (U-107) |
| L | Is the building ready for the completion inspection? | `HO`, `AA` | Designed |

### 3.3 Main contractor

| Step | What the contractor asks today | Where the product answers | Status |
| --- | --- | --- | --- |
| E | What exactly must I price, with which addenda? | `TN` package | Designed |
| F | What is in my contract, and what dates bind me? | Contract register | Built |
| F | What am I expected to submit, by when? | None | Missing (U-102) |
| F | Which makes may I use for each system, and may I propose an equal? | Specification files; deviation or alternative MAS exists for equals | Missing (U-101) |
| F | May this subcontractor start? | None | Missing (U-106) |
| G | Where is my submittal, with whom, since when? | Submittal status and ball-in-court | Built |
| G | What do the comments require, and what do I send back? | Review comments, actions, next revision | Built (review); actions Designed |
| G | By what date must I resubmit, and can I ask for more time? | No date | Missing (U-103) |
| G | Is this the current drawing on site? | Drawing register, QR (U-06) | Built (register); QR Designed |
| G | Can I send the answer to my subcontractor without saving and attaching files? | Download only | Missing (U-104) |
| H | When must I order to meet the programme? | U-74 (R2), lead time not recorded on a submittal | Partly (U-102) |
| H | Is the authority approval of the product still valid? | Certificate is a file on the submittal; no expiry watch per maker | Partly (U-101) |
| H | What was delivered and accepted? | Delivery log | Designed |
| I | What must I inspect today and who attends? | WIR, ITP, calendar | Designed |
| I | Who is on site and allowed to work? | Roster, attendance, staff documents | Built (roster, attendance); permits Designed |
| I | What did I promise in the last meeting, and what is mine now? | Actions in My Work | Designed (M06-4a) |
| I | What did the consultant instruct, in writing? | Instructions in `DC` correspondence; verbal instruction log is U-50 (R2) | Designed |
| J | Is the instruction a variation, and what is its status? | `VD` | Designed |
| J | Where is my payment claim? | Payment tracker (L-061) | Designed |
| K | Which tests remain for each system before energising? | R4 (`T&C`) | Partly (U-107) |
| K | Which NOCs do the utilities still need, and when do they expire? | `AA` permits with validity | Designed (add F-4 to the rule data) |
| L | Which snags are mine, and which are closed? | Snag design | Designed |
| L | What must go into the handover file? | `HO` checklist | Designed |

### 3.4 Subcontractor, through the main contractor

A subcontractor has no login. The question is whether the main contractor can act for it without leaving the system.

| Step | What the subcontractor asks today | Where the product answers | Status |
| --- | --- | --- | --- |
| E | Did I win, and what is my scope? | Subcontract tender; scope on the contract record | Built (tender), Designed (scope) |
| F | Am I approved to work on this project? | None | Missing (U-106) |
| F | Which makes and standards apply to my trade? | None | Missing (U-101) |
| F | What must I give you to submit, by when? | None | Missing (U-102) |
| G | Did the consultant answer, with what comments? | The main contractor downloads and sends by its own email | Missing (U-104) |
| G | Can I have a printed set of the answer? | Rendered PDF by download | Partly (U-104) |
| G | By when must I send the correction? | None | Missing (U-103) |
| I | What did the meeting decide for my trade? | Actions assigned to the main contractor, subcontractor named in the text | Partly (U-105) |
| I | Where do I work this week? | Daily report, look-ahead (U-54, R2) | Partly |
| J | What is my payment and variation position? | Subcontract money is private to the main contractor (L-039) | Designed |
| L | Which snags are mine? | Snags can name a trade | Designed |

## 4. The gaps, in order of harm

Numbers continue after U-100. Priority **P1**: work stops, money or a claim or an approval is at risk. **P2**: phone calls, rework or a weak record. **P3**: convenience.

| U- | Gap | What is missing | Harm without it | Priority | Proposed release | Effort |
| --- | --- | --- | --- | --- | --- | --- |
| U-101 | **Requirements and accepted makers of a system, as data**, compared with each submittal | Requirement and vendor list records per project, frozen with the tender set, changed only by addendum, variation or accepted equal; a rule-based comparison on the review page; certificates and their expiry per maker (F-6, F-7) | The consultant checks by hand against a paper specification. A wrong product can be approved. The owner asked for this in particular | P1 | R1 (decided) | L, in `SAS` |
| U-102 | **Submission schedule**: every submittal owed, before it exists | A planned register per system with planned submission date, review days, lead time, required-on-site date, the responsible party and subcontractor, linked to the submittal once it is made. Views: not yet submitted and late | Nobody can say what has not been submitted. Long-lead orders are missed | P1 | R1 (decided) | M, in `SAS` |
| U-103 | **Dates of a submittal the reviewer sets**: resubmission date, extension with a reason, and what passes when it is missed | `resubmit_by` on a returned revision, extensions, overdue flags, escalation; never acceptance by silence | A rejected item waits for weeks and no one owns the delay | P1 | R1 (decided) | S, in `SAS` |
| U-104 | **Send to a subcontractor by email with attachments, and print for it** | A send by a permitted person to the recorded contact, only of the subcontractor's own documents, with a transmittal record, hashes, bounce and size handling | Files leave the system through personal email, with no proof and sometimes the wrong version or money | P1 | R1 (decided) | M, in `SAS` |
| U-105 | **Check of a meeting action** | A check day and a named checker, a recorded check with its result, and a flag when not done, with a view across meetings | The action list is read only at the next meeting; a promise for Tuesday is missed | P1 | R1 (decided) | S, in `SAS` |
| U-106 | **Approval of subcontractors and suppliers for the project** | A submittal kind `party_approval` with the company's licence, classification, references and approved activities; the consultant's and the client's decision; a note of the municipality approval where needed (F-1); submissions, attendance and gates name only approved companies | A company works on site without approval, and the law asks for prior approval | P1 | R1: record and decision only (decided). Gates later | M |
| U-107 | **Testing and commissioning by system**, brought forward from R4 | A test plan per system, pre-commissioning checklists, witnessed tests with invited attendees, results and certificates, readiness before utility and Civil Defence inspections | The last three months of a tower are run on spreadsheets; the client cannot see whether a system works | P1 | R2 for the systems whose test an authority wants to see (decided); the rest stays R4 | L |
| U-108 | **Mobilisation submittals and key staff** | Submittal kinds for programme, HSE plan, quality plan, site logistics plan, environmental plan and temporary works; a key staff approval (`party_approval` of a person, with documents from staff records) | Work starts with plans nobody can show as approved | P2 | R1 (kinds), R2 (key staff) | S |
| U-109 | **Factory acceptance tests and factory visits** | A record per equipment: date, place, witnesses, report, result, comments, linked to the submittal and the delivery | Equipment is shipped with defects found only on site | P2 | R2 | M |
| U-110 | **Design-stage submissions and client approvals** | A stage submission (concept, schematic, detailed, tender) with its drawing and document set, comment rounds, the client's approval with a date, and what it froze | The client cannot show what was approved, and late design changes are argued | P2 | R2 | M |
| U-111 | **Coordination and builder's work before a pour** | A coordination submittal kind for combined services and openings drawings, and a pour card line that names the approved sheet; open clashes listed per level | Cutting concrete after the pour, and rework of services | P2 | R2 | S |
| U-112 | **Mock-ups as records** | A mock-up with its location, photos, inspection and approval, linked to the specification clause and to later WIRs as the standard | The quality standard of finishes is argued after the work is done | P2 | R2 | S |

Related items that already have a number and are not new: U-74 order-by planner (R2, pull it beside U-102), U-56 handover document collection (R2), U-59 email-in and call log (R2), U-50 site instruction log (R2), U-55 laboratory booking (R2), U-54 weekly work plan (R2), U-33 AI compliance check of a submittal (R5; `SAS` prepares its input). The bill of quantities, contract sums and payment certificates stay R2 by the earlier scope.

### 4.1 Data to add to what is already designed

These need no new record, only rows of the authority rule packs or settings:

- du (F-4): design, construction and material NOCs, the site inspection at about 70 per cent, the six-week room handover, twelve-month validity;
- DEWA (F-5): the substation approval step where the NOC asks for it;
- DDA (F-3): the completion list, checked against the DDA rows of the rule pack;
- Civil Defence listing (F-7) and municipality product certification (F-6) as certificate kinds of U-101.

### 4.2 What is not a gap

Checked in the design text and covered: RFIs, instructions and correspondence, transmittals, drawing register and revisions, inspections (WIR, MIR), NCR, snags, permits to work, incidents, daily report, weather, blockers, meetings and minutes, material samples, deliveries and stock, variations, deviations, extension of time records, payment claim status, authority permits and gates, handover checklist and taking over, chat between account holders (ADR-0020; subcontractors appear in the directory and have no chat), attendance and staff documents.

After completion, the certificate of Law No. 3 of 2026 (F-9) and the defects period are outside scope (L-042, L-049). The handover file keeps what the owner needs to apply.

## 5. Not verified

- The official text of Law No. 7 of 2025 and of Law No. 3 of 2026 was not read (one did not load).
- How the municipality approves a subcontract under Law No. 7 is not published in what was found. Do not build a gate on it before it is confirmed.
- The du and DDA pages show no date of last change.
- No UAE consultant or contractor has reviewed this walk. The priorities are judgement.
