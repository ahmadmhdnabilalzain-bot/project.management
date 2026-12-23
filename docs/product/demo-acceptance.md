# Demo acceptance

A walk through the showcase of `claude/p4-showcase-all` at `60489b80` by a tester who built none of its pages, 23 December.

## How it was walked, and what it cannot say

A demo build, in Chromium, signed in as the developer (Cedar Plateau), the lead consultant (Alder and Finch) and the main contractor (Ironbark). A script followed every link under the project.

The server was **faked**: it answered sign-in, the project and the permissions of one role for each party, and nothing else. So the preview pages and the tiles of the home page are tested; **the real pages (drawings, submittals, quality, the bell, My Work) are not**, and neither is any link into them. The 60 searches that preview pages make into drawings and submittals all name a number or title of seed file 03; whether the hosted data holds them is for a walk on a real server.

## Findings, worst first

| # | Viewer and page | What is wrong | Fix proposed |
| --- | --- | --- | --- |
| 1 | Developer and contractor: `materials/register` MAT-LH-0004, `materials/deliveries`, `materials/stock`, against `systems/systems/sys-finishes` | The lobby marble is "Approved", 150 m² were delivered and 140 m² are in the store. Its sample page shows it laid in the lobby and checked on site. Its submittal SUB-LH-MAS-005 still waits for the **developer's** approval, and the home page asks the developer to decide. A developer reads this as "they bought the stone before I agreed" | `statusOf` in `materials/rules.ts` treats `developer_approval` as in review. Remove deliveries `mdl-006`, `mdl-007`, stock `stk-017` and the order check of `mat-004` |
| 2 | All: `materials/long-lead` "Punched aluminium windows", against `systems/systems/sys-facade`, `money/quantities` and `site/programme` | Long lead says the submittal is still to be submitted and nothing is ordered. The system is Approved (A), 150 of 412 windows are installed and the windows of L1 to L5 are 100% done | The order, factory test and first batches are done; only the last batch is on its way. The material record of the window profile needs the approved submittal too (the materials tests tie them) |
| 3 | All: `communication/handover` against `authority/readiness` | Authority requirements: "9 of 12 met, 3 missing" on one page, "9 of 20 in hand, 11 still to get" on the other | One list of what the completion certificate needs; both pages count it |
| 4 | All: `communication/calendar`, `decisions`, `rfis` | Things fall on days nobody works: DEC-LH-0001 due Sunday 20 December, deliveries on Sunday 27 December, DEC-LH-0005 due 1 January, RFI-LH-034 due on a Sunday, transmittal TMT-LH-0022 sent on one, and samples and materials "decided" on Sundays | Pass these records through `onWorkingDays` before `resolveSeed` (the facts page) |
| 4a | Consultant: home against `quality-safety/inspections` | "Inspections asked for: 9, waiting for you to book: 2" on the home page; the list has 10 booked or requested, 3 of them "Requested" | The tile reads only file 22; count the records the page counts |
| 5 | Developer: `money/budget` against `money/contracts` | Committed by contract AED 131,580,000; the developer's four contracts add to AED 125,450,000. AED 6,130,000 has no contract to open | Show the missing contracts (project manager, cost consultant and the others), or make the sum that of the list |
| 6 | All: `systems/systems/sys-*` at 1440 | The whole page scrolls sideways (1479 px): the link "Design stage, frozen into the contract at tender" does not wrap | **Fixed here** (shorter words). The facts block should also wrap a long link (shared part) |
| 7 | All, 834 px | Tables are cut at the right edge and must be scrolled sideways: `authority/board` (five tables), `authority/readiness`, `stages/design` and more | Fewer columns at 834 (reference and authority under the name), as the systems list does |
| 8 | All: `stages/overview` against `site/programme` and `money/contracts` | Handover 8 October 2027 on one page, 9 October 2027 on the others | The stages page takes the programme's day, not a moved one |
| 9 | Developer: `money/variations` against `site/programme` | 17 days are "added to the programme" by approved variations, yet the handover and the contract completion are unchanged and nothing says why. A developer will ask whether handover moves | Say on the variations page whether the days are absorbed by float or move the date |
| 10 | Contractor and developer: `materials/register` | Some "Approved" materials have no decision date ("–"), among them the reinforcement steel | Take the date of the submittal's answer |
| 11 | All: `materials/long-lead` against `systems/systems/sys-lifts` | Lifts needed on site 22 January on one page, 1 February 2027 on the other | One date |
| 12 | Developer: `money/claims` | Claims start at number 7; where are 1 to 6, after a year on site? | Show all, or say "the last twelve months" and keep them |
| 13 | All: `quality-safety/emergency` | Invented `+971` numbers, against rule 5 of the showcase ("no phone numbers"). They are said to be made up | Keep the two public short numbers, write "site number" for the rest, or change the rule |
| 14 | Home of the contractor | Four tiles, and none for progress, claims or open RFIs: the thinnest home of the three, for the party that works in it all day | Tiles for progress against plan, payment claims and RFIs waiting |

| 15 | All, Arabic: `chat/conversations` | Every message and conversation title of an example chat is English on an Arabic page | Arabic text beside each message, shown by language |
| 16 | All, Arabic: `materials/samples/*` (finish, sealer, specification title, certificate titles), `communication/transmittals` (document titles), `quality-safety` detail pages (drawing titles), `money/orders` (descriptions) | English words in Arabic pages | `_ar` fields in those files |

## What a developer would still ask

- Will the handover date hold? Progress is 6.4 points behind, one milestone is 20 days late, and the forecast handover is exactly the baseline. No page explains how it is recovered.
- What will the building cost in the end? Budget, approved and pending variations and fines are on separate pages, with no forecast final cost.
- What does the site look like today? No photographs of progress were found.

## Fixed on this branch

- The meeting tile and the action tiles of the home page counted from the days in the file, not from the Tuesdays the pages show ("last weekly meeting: 2 days ago" against 15 December in the minutes).
- The delivery tile of the contractor counted every company's deliveries ("2 late") against the contractor's own list ("Late 1").
- On money pages, linked variations and contracts showed their English titles in Arabic.
- Finding 6, in English.

## Arabic

No console error, no `undefined` or `NaN`, and no raw key was found in either language. The layout mirrors properly on the pages looked at.
