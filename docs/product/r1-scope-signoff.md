# R1 scope sign-off list

One list for the owner to approve, in plain words. It holds every item proposed
into R1 since the last sign-off, so a "yes" or "no" per row settles R1.

- **Status:** signed off on 2026-12-07 (L-052). The owner said yes to every row, so section 6 is not used. Every item is in R1 and must work in the demo.
- **Sources:** `docs/product/gap-analysis-L041.md` §7 (U-38 to U-60), `docs/product/research/coverage-l014-l047-and-brainstorm.md` (U-61 to U-99), ledger L-041 to L-050, and `docs/HANDOVER.md` for the release changes the leader listed.
- **Size** is the effect on R1: S is up to about 2 weeks of one worker, M up to about 6 weeks, L more. U-61 and above carry the research's own size. Sizes for U-38 to U-60, the tender stage, the assistant and the EOT record are leader estimates, because no spec costed them.
- **Demo only** marks items that exist only in the demo environment, never in a client's production.
- Scope ends at handover (L-042). Unit sales and the year after handover are out of scope (L-049), so nothing below covers them.

## How to answer

Mark each row **yes**, **no** or **later**. A "later" moves the item to the
release in the "If you say no" note, or to a release the owner names.

**Size warning.** R1 is large already, and L-034 says speed first. The leader's
cut rule is: anything the owner named gets at least a lite R1 version, and an
item the owner did not name stays in R1 only if a named item depends on it.
Section 6 lists the cheapest items to move if R1 has to shrink.

## 1. Items the owner named in L-041

| ID | What it is | Why it matters to the buyer | Size | Demo only |
| --- | --- | --- | --- | --- |
| U-38 | One record that says "party A cannot do X because party B has not done Y", with a clock and an escalation path | The client sees who is holding up whom. This is the owner's ceiling and CCTV example | M | No |
| U-39 | A per-project table of who is responsible for each trade and place, so blockers and reviews route to the right person | Blockers reach someone by name without hand-routing. U-38 needs it | S | No |
| U-40 | A "my package" dashboard that shows a subcontractor only its own drawings, tasks, deliveries and blockers | Each party sees only what relates to it (L-038) | M | No |
| U-41 | A client dashboard with progress, issues, days to handover, timeline adherence and the biggest delays | The owner's remote oversight, without asking for reports | S | No |
| U-42 | Discussion threads on any record and in-app chat between people on the project. Chat is not a formal notice | Parties stop using WhatsApp and email. Who may message whom waits on owner question j | L | No |
| U-43 | A transmittal with a receipt is created automatically each time a document passes between parties | Nobody builds transmittals by hand for the normal flow | S | No |
| U-44 | One calendar of inspections and meetings, shown only to the people involved | Everyone sees their own inspections and meetings in one place | M | No |
| U-45 | One register of every submittal, with a column showing each party's state and age | The document controller drops the spreadsheet | S | No |
| U-46 | Each review comment becomes an action for the submitter, and resubmission is blocked until every action is closed with a justification | The most visible difference from email: nothing is lost between rounds | L | No |
| U-47 | Company stamps and review stamps on submitted and reviewed PDFs. Legal acceptance of an electronic stamp is UNVERIFIED | Matches how UAE sites stamp drawings today | M | No |
| U-48a | Specification sections go through the same review chain as drawings | The owner said the same chain applies to specifications | S | No |
| U-49a | Basic checks before a submission goes out: title block, revision, file name, stamp. No AI | Fewer packages come back for avoidable mistakes | S | No |
| U-51 | A delivery log tied to approved materials, with a lite view of site stock | The client sees what arrived against what was approved, before the full supply chain in R3 | M | No |
| U-52 | A baseline programme loaded from Excel, with a flag when an activity runs late and who is responsible | Without it the client cannot see delay in R1. P6 and MSP import stay R2 | M | No |
| U-53 | A countdown to the handover date and milestones, with a simple adherence figure | The one number the investor asks about first | S | No |
| U-60 | A guest entry for selling: type a project name, pick a party, company and role, and enter as a synthetic persona | The owner's own sales flow. Refused outside the demo profile | M | Yes |

Left out of R1 on purpose, with the reason: U-50 (site instruction and call
log), U-54 (weekly work plan), U-55 (lab booking), U-56 (O&M collection), U-57
(offline web), U-58 (translation) and U-59 (email-in) are R2, because no R1 item
the owner named depends on them. U-48b (BOQ in the chain) is R2 and needs the
BOQ module.

## 2. Items from the owner's messages L-045 to L-050

| ID | What it is | Why it matters to the buyer | Size | Demo only |
| --- | --- | --- | --- | --- |
| Tender stage (L-049, no U-id yet) | The consultant issues the tender package to invited bidders. Bidders ask questions and submit sealed bids that open only after the deadline. The consultant compares bids and recommends an award, the owner approves, and the award brings the main contractor onto the project | Tender is the second stage of every UAE project. The owner named it. Bidders never see each other's bids | L | No |
| U-64 | A register of deviations from the specification: request, justification, consultant decision, and a client decision when needed | The investor paid on the specifications and wants to know about every deviation (L-045) | M | No |
| U-65 | A register of possible variations with cause, time and scope effect and status. Without money at the sign-off; since 23 December the client sees the price of a variation on its own contract (L-086) | The investor sees early what could change the programme or the scope, for example work held by heavy rain | M | No |
| EOT records (L-045, no U-id) | A record of each extension-of-time request and its decision. Valuation stays R2 | The handover date moves only through an approved extension, and the client must see it | M | No |
| U-66 | A log of authority inspection visits with date, outcome, comments and report, visible to every party | Municipality, Civil Defence and other inspection results reach everyone, including the client | S | No |
| U-67 | A flag marking a drawing set as authority-approved, so the consultant can tell a submission is checked against the stamped set. Side-by-side compare is R2 | The consultant's main check in UAE practice is against the authority-stamped set | M | No |
| U-68 | One handover-readiness percentage with the list of what still blocks handover | The investor sees at a glance how close handover really is | S | No |
| U-70 | A fixed weekly summary for the investor: progress, delays and who, issues, deviations, variations, inspections and blockers. AI wording comes in R5 | The investor reads one page on Monday | S | No |
| U-73 | A log of open client decisions (finishes, colours, scope choices) with due dates and the effect of lateness | Client lateness is a common cause of delay, and this makes it visible | S | No |
| U-86 | An emergency contact tree and emergency organisation chart | Everyone knows who does what in an emergency | S | No |
| AI assistant widget (L-048, L-049, no U-id) | A chat widget at the bottom of every screen for every party. It answers only from what is recorded and says so when nothing is. Read-only in R1 | The owner wants it on every screen and sees it as a selling point. For a client's real records it needs owner question k answered yes. The demo runs it on synthetic data | L | No |
| AI review hints (L-048, ADR-0008 Amendment 2) | Hints to the uploader and the reviewer on drawings and submittals. Hints only, never a blocker. Class (a) document checks are R1. Class (b) symbol and count checks are R1 if their accuracy gate passes. Classes (c) and (d), which measure and calculate, are R2 or later. Off by default for each client and project (replaced after sign-off by L-055 k: on for commercial clients, off and locked for government clients) | The owner's "auditor who does not act". For a client's real drawings it needs owner question k answered yes. The demo runs it on synthetic data | L | No |
| U-100 | Every material sample (tiles, fittings, any material) is a submittal, with photos as submitted and as approved. Approved samples show on the client's side. A mismatch found on site becomes a deviation or an NCR | The client who finds a different material installed can compare it with what was approved (L-050) | M | No |

## 3. Staff and company documents (L-046)

The owner wants these in the demo and in R1, with synthetic people in the demo. A staff document is private to the employing organisation, and other parties see only a status.
They leave spec 06's R3 for staff of every party. Payroll, wage data and labour
accommodation stay later.

| ID | What it is | Why it matters to the buyer | Size | Demo only |
| --- | --- | --- | --- | --- |
| U-62 | A register of staff and company documents for every party, with expiry dates. Only the employer sees a document. Other parties see only valid, expiring or expired | Every party manages its people and licences in one place (L-046) | M | No |
| U-63 | A "share with PRO" button on an expiring document that opens a tracked task for the company's PRO | The company acts on an expiring visa before it lapses | S | No |
| U-61 | A project organisation chart with the key named people of the owner, consultants, contractors and subcontractors | The owner asked for one chart that shows who is who | S | No |
| U-69 | One calendar of everything that expires: staff documents, company licences, permits, plant certificates, bonds, insurance | One place to see what lapses next | M | No |
| U-71 | A template of the documents each position must hold. UNVERIFIED per position: check the municipality and MoHRE lists | HR and HSE do not have to remember each certificate | S | No |

## 4. Release change

| ID | What it is | Why it matters to the buyer | Size | Demo only |
| --- | --- | --- | --- | --- |
| G-24 | In R1, an NCR on a subcontractor's work closes with either a "no back-charge" decision or a recorded estimated cost. The link to a real back-charge record starts in R2 | Quality problems get a cost decision from the start, without waiting for the R2 commercial module | S | No |

## 4a. Site attendance from devices (L-053)

The owner added this after the list went out: attendance linked to the devices a site already has, built in R1 and shown in the demo (L-053). It is item 36 of the R1 coverage list.

| ID | What it is | Why it matters to the buyer | Size | Demo only |
| --- | --- | --- | --- | --- |
| Item 36 (L-053) | Site attendance from devices: a kiosk that reads the gate card, and the biometric, face, card and turnstile terminals a site already runs, connected directly or through a gateway or a file export. The device matches the worker itself, and the platform stores the time, the direction and who, never a fingerprint or a face. A live on-site list, a muster list, late and absent views, and manpower that feeds the daily log. Design: `docs/design/06-site-attendance.md` (ADR-0010 Amendment 1) | The main contractor sees who is on site now. Other parties see only headcounts per company | L | Simulator only |

## 5. Leader decided, for information

The owner signs business scope only. These are technical or release-plumbing
decisions the leader made. They need no answer. Say so if one worries you.

- **`schedule:*` permissions.** The schedule permissions (spec 01 §3.4) that investor and consultant roles hold from R2 move to R1, because U-41, U-52 and U-53 need them. Size S. No spec records this move yet, so it is the leader's to confirm.
- **Minimal worker deployment record.** It moves to R1, because R1 kiosk sign-on and the device authorisation list need it (L-053, ADR-0010 Amendment 1). It is the staff-documents roster, so it adds no new screen.
- **Demo data masking.** The demo holds synthetic people and documents only, with no real identity numbers, and masking stays on (spec 06 R-2). Size S, demo only.

## 6. If R1 has to shrink

The cheapest rows to move to R2 without breaking a named item, in order:

1. **U-67, U-70, U-71.** Nobody depends on them. They add polish.
2. **U-69.** U-62 still holds the expiry dates without the single calendar.
3. **U-42 chat.** It waits on owner question j. Record-linked discussion threads can ship first and direct chat later.
4. **AI review hints class (b).** Class (a) and the rule checks in U-49a cover the first need. Class (b) is R1 only if its accuracy gate passes.
5. **U-47 stamps.** Their legal acceptance is UNVERIFIED. A scanned paper stamp is the fallback.

Moving any of these changes the demo, so say so before a prospect sees it.

## 7. Items that wait on the owner

**Since sign-off:** questions j and k are answered by L-055. Nothing in this section waits on the
owner. The text is kept as signed.

- **Question j** (who may message whom) decides the chat rules in U-42.
- **Question k** (where the AI model runs, in plain words: may a client's drawings be processed outside the UAE if that client switches it on?) must be answered yes before the assistant or hints run on a client's real records. The demo runs on synthetic data.
