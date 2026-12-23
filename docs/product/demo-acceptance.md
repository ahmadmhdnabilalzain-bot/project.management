# Demo acceptance

A walk through the showcase of `claude/p4-showcase-all` at `2f99d133` (every area, the new look) by a tester who built none of its pages, 23 December. The data was also opened as on 24, 27 and 30 December.

## How it was walked, and what it cannot say

A demo build, in Chromium, signed in as the developer (Cedar Plateau), the lead consultant (Alder and Finch) and the main contractor (Ironbark). A script followed every link under the project.

The server was **faked**: it answered sign-in, the project and the permissions of one role for each party, and nothing else. So the preview pages and the tiles of the home page are tested; **the real pages (drawings, submittals, quality, the bell, My Work) are not**, and neither is any link into them. The 60 searches that preview pages make into drawings and submittals all name a number or title of seed file 03; whether the hosted data holds them is for a walk on a real server.

## The look (new head)

| # | Viewer and page | What is wrong | Fix proposed |
| --- | --- | --- | --- |
| L1 | All, 1440: `materials/register` | The last column is cut off the right edge ("Decid...") | Narrow "Status" and "Submitted by", or put the date under the submittal |
| L2 | All, 1440 and 834: `systems/systems/sys-*` | The facts card holds more than its width: names and the link run over its border at 1440, and at 834 the whole page scrolls sideways | Let the value column shrink and wrap (`minmax(0, 1fr)`) in the facts block |
| L3 | All, 834: home | A tile title is cut: "Open actions from m..." | Let titles wrap |
| L4 | All, 834: `authority/board`, `authority/readiness`, `stages/design`, `site/progress` | Tables are wider than the page and are scrolled sideways to be read | Fewer columns at 834, as the systems list does |

![The material register at 1440](demo-acceptance/register-cut-1440.png)

![The facts card at 1440](demo-acceptance/facts-out-of-card-1440.png)

![The home page at 834](demo-acceptance/home-title-cut-834.png)

## Findings, worst first

| # | Viewer and page | What is wrong | Fix proposed |
| --- | --- | --- | --- |
| 1 | Developer and contractor: `materials/register` MAT-LH-0004, `materials/deliveries`, `materials/stock`, against `systems/systems/sys-finishes` | The lobby marble is "Approved", 150 m² were delivered and 140 m² are in the store. Its sample page shows it laid in the lobby and checked on site. Its submittal SUB-LH-MAS-005 still waits for the **developer's** approval, and the home page asks the developer to decide. A developer reads this as "they bought the stone before I agreed" | `statusOf` in `materials/rules.ts` treats `developer_approval` as in review. Remove deliveries `mdl-006`, `mdl-007`, stock `stk-017` and the order check of `mat-004` |
| 2 | All: `materials/long-lead` "Punched aluminium windows", against `systems/systems/sys-facade`, `money/quantities` and `site/programme` | Long lead says the submittal is still to be submitted and nothing is ordered. The system is Approved (A), 150 of 412 windows are installed and the windows of L1 to L5 are 100% done | The order, factory test and first batches are done; only the last batch is on its way. The material record of the window profile needs the approved submittal too (the materials tests tie them) |
| 3 | All: `communication/handover` against `authority/readiness` | Authority requirements: "9 of 12 met, 3 missing" on one page, "9 of 20 in hand, 11 still to get" on the other | One list of what the completion certificate needs; both pages count it |
| 4 | All: `communication/calendar`, `decisions`, `rfis` | Things fall on days nobody works: DEC-LH-0001 due Sunday 20 December, deliveries on Sunday 27 December, DEC-LH-0005 due 1 January, RFI-LH-034 due on a Sunday, transmittal TMT-LH-0022 sent on one, and samples and materials "decided" on Sundays | Pass these records through `onWorkingDays` before `resolveSeed` (the facts page) |
| 4a | Consultant: home against `quality-safety/inspections` | "Inspections asked for: 9, waiting for you to book: 2" on the home page; the list has 10 booked or requested, 3 of them "Requested" | The tile reads only file 22; count the records the page counts |
| 5 | Developer: `money/budget` against `money/contracts` | Committed by contract AED 131,580,000; the developer's four contracts add to AED 125,450,000. AED 6,130,000 has no contract to open | Show the missing contracts (project manager, cost consultant and the others), or make the sum that of the list |
| 8 | All: `stages/overview` against `site/programme`, `money/contracts` | Opened on 23 or 24 December, handover starts 8 October 2027 on the stages page; the programme and the contract say 9 (on the 24th: 10, a Sunday) | One handover day, moved to a working day in one place |
| 9 | Developer: `money/variations` against `site/programme` | 17 days are "added to the programme" by approved variations, yet the handover and the contract completion are unchanged and nothing says why. A developer will ask whether handover moves | Say on the variations page whether the days are absorbed by float or move the date |
| 10 | Contractor and developer: `materials/register` | Some "Approved" materials have no decision date ("–"), among them the reinforcement steel | Take the date of the submittal's answer |
| 11 | All: `materials/long-lead` against `systems/systems/sys-lifts` | Lifts needed on site 22 January on one page, 1 February 2027 on the other | One date |
| 12 | Developer: `money/claims` | Claims start at number 7; where are 1 to 6, after a year on site? | Show all, or say "the last twelve months" and keep them |
| 13 | All: `quality-safety/emergency` | Invented `+971` numbers, against rule 5 of the showcase ("no phone numbers"). They are said to be made up | Keep the two public short numbers, write "site number" for the rest, or change the rule |
| 14 | Home of the contractor | "Meeting actions on you: 7" in the tile, "Actions register, yours: 1" in the card under it (the tile counts the company). Also: four tiles only, none for progress, claims or open RFIs | Call the tile "on your company", or count the person. Add tiles for progress, claims and RFIs |

| 15 | All, Arabic: `chat/conversations` | Every message and conversation title of an example chat is English on an Arabic page | Arabic text beside each message, shown by language |
| 16 | All, Arabic: `materials/samples/*` (finish, sealer, specification title, certificate titles), `communication/transmittals` (document titles), `quality-safety` detail pages (drawing titles), `money/orders` (descriptions) | English words in Arabic pages | `_ar` fields in those files |
| 17 | All, opened on Sunday 27 December: home and `quality-safety/inspections` | "Workers on site today: 166" and "Inspections asked for, 3 today" on a day nobody works | "Last working day", as the workforce page already says; no inspection today on a Sunday |
| 18 | Developer: `materials/register` MAT-LH-0052 against `communication/decisions` | The door hardware set is "Approved" and 160 sets are expected, while the developer's choice of its finish (DEC-LH-0001) is overdue | Show it as approved except the finish, or hold the order |

## What a developer would still ask

- Will the handover date hold? Progress is 6.4 points behind, one milestone is 20 days late, and the forecast handover is exactly the baseline. No page explains how it is recovered.
- What will the building cost in the end? Budget, approved and pending variations and fines are on separate pages, with no forecast final cost.
- What does the site look like today? No photographs of progress were found.

## Fixed on this branch

- The delivery tile of the contractor counted every company's deliveries ("2 late") against the contractor's own list ("Late 1").
- On money pages, linked variations and contracts showed their English titles in Arabic.
- The link that made system pages scroll has shorter words (finding L2 remains).

The meeting days of the home tiles, found by this walk, were fixed by the area's owner on the new head.

## Arabic

No console error, no `undefined` or `NaN`, and no raw key was found in either language. The layout mirrors properly on the pages looked at.
