# Demo acceptance

A walk through the showcase of `claude/p4-showcase-all`, last at `face5c44`, by a tester who built none of its pages, 23 December.

## How it was walked, and what it cannot say

A demo build, in Chromium, signed in as the developer (Cedar Plateau), the lead consultant (Alder and Finch) and the main contractor (Ironbark). A script followed the links under the project (at most two records of each kind on the later rounds).

The server was **faked**: it answered sign-in, the project and the permissions of one role for each party, and nothing else. So the preview pages and the home page are tested; **the real pages (drawings, submittals, quality, the bell, My Work) are not**, and neither is any link into them.

On `face5c44` only English at 1440 was walked again. The findings on Arabic, 834 and other days come from `97f49abd` and earlier.

## The look

| # | Viewer and page | What is wrong | Fix proposed |
| --- | --- | --- | --- |
| L1 | All, 1440: `materials/register` | The last column is cut off the right edge ("Dec...") | Narrow "Status" and "Submitted by", or put the date under the submittal |
| L2 | All, 1440 and 834: `systems/systems/sys-*` | The facts card holds more than its width: names and the link run over its border at 1440, and at 834 the page scrolls sideways | Let the value column shrink and wrap (`minmax(0, 1fr)`) in the facts block |
| L3 | All, 834: home | A tile title is cut: "Open actions from m..." | Let titles wrap |
| L4 | All, 834: `authority/board`, `authority/readiness`, `stages/design`, `site/progress` | Tables are wider than the page and are scrolled sideways to be read | Fewer columns at 834, as the systems list does |

![The material register at 1440](demo-acceptance/register-cut-1440.png)

![The facts card at 1440](demo-acceptance/facts-out-of-card-1440.png)

![The home page at 834](demo-acceptance/home-title-cut-834.png)

## Open, worst first

| # | Viewer and page | What is wrong | Fix proposed |
| --- | --- | --- | --- |
| A | Developer: `money/variations` against home, `money/contracts`, `site/programme` | Variations now says Ironbark's completion "moves from 9 Oct 2027 to 20 Oct 2027". Home, contracts and programme still say 9 October, "on the baseline date". The one date a developer cares about has two answers | Show the moved date everywhere, or say the extension is not yet granted |
| B | Developer: `money/budget` | "Contingency left after variations: -472,000" beside "Under the budget by 2,778,000", with no word on either | Mark the overrun and say what covers it |
| D | Contractor: home | "Meeting actions on you: 7" in the tile, "Actions register, yours: 1" in the card under it (the tile counts the company) | Call the tile "on your company", or count the person |
| E | Developer: `materials/register` MAT-LH-0052 against `communication/decisions` | The door hardware set is "Approved" while the developer's choice of its finish (DEC-LH-0001) is overdue | Show it as approved except the finish, or hold the order |
| F | All: `materials/register` | The door frames and door hardware are "Approved" with no decision date ("–") | Take the date of the submittal's answer |
| G | All: `materials/long-lead` against `systems/systems/sys-lifts` | Lifts needed on site 30 January 2027 on one page, 1 February on the other | One date |
| H | All: `materials/long-lead`, `materials/samples/smp-001` | A date on 1 January 2027 and one on Sunday 20 December | Move to working days, as the rest now are |
| I | All, Arabic: `chat/conversations` | Every message and conversation title of an example chat is English on an Arabic page | Arabic text beside each message, shown by language |
| J | All, Arabic: `systems/systems/*` (what was offered), `communication/transmittals` (document titles), `money/orders`, `materials/samples/*` (finish, certificate titles), `quality-safety` detail pages | English words in Arabic pages | `_ar` fields in those files |

## Fixed by the owners of the areas while the walk went on

- The lobby stone waits for the developer everywhere: not in the store, and "In review" for the contractor.
- The windows are approved and partly installed on every page, long lead included.
- Handover and readiness count the same authority requirements.
- Events no longer fall on closed days (but see H).
- The budget says where the AED 6,130,000 outside the four contracts is, and gives a forecast final cost.
- Claims say that months before 7 are not part of the example.
- No invented phone number on the emergency page.
- The home of the contractor has progress, claims and RFIs, and every home leads with progress and days to completion.
- One handover day on the stages page and the contract.

## The clock

At `31f75335`, English, the browser set to 24 December 09:00, 13:00 and 20:00 in Dubai, 25 December, 3 January and 20 January. No console error at any time. Believable at each: permits in force during working and evening hours and none on a Sunday with "The site is closed today", something late, meetings called held only when past, the last weekly meeting one to five days ago, nothing to check today on a Sunday.

Still wrong:

| # | When and where | What is wrong | Fix proposed |
| --- | --- | --- | --- |
| T1 | 24 December, the day of the showing: home of every party, programme, contracts | "Days to completion 290: 10 October 2027", a Sunday | Move the completion date to a working day where it is worked out, once for all pages |
| T2 | Every later meeting | The demo dates itself from the day it is opened: always 290 days left, and completion moves from 10 October (24 December) to 20 October (3 January) and 6 November (20 January), each "on the baseline date". A client who saw it before will notice | For later meetings, let the demo's day 0 be set once, or say on the page that the dates follow the day |

Commits `b94247f9` and `20e1b487` came after this pass and, by their messages, address the completion date (A, perhaps T1), contingency (B), the door hardware (E), the lift date (G), meeting actions (D) and the inspection count. **They were not walked.**

Fixed on this branch:

- On 24 December the home page said "next authority inspection in 8 days", which is 1 January; the inspections page moves it to a working day, and now the tile does too.
- The consultant's inspection tile counted visits as "today" on days the list had moved them from (and on a Sunday).
- "Workers on site today" on a closed day now reads "Workers, last working day".

## What a developer would still ask

- Will the handover date hold? Progress is 6.4 points behind, one milestone is 20 days late, and the forecast handover is exactly the baseline. No page explains how it is recovered.
- What does the site look like today? Look for photographs of progress from the home page: none is offered there.

## Fixed on the branches of this walk

- The delivery tile of the contractor counted every company's deliveries against the contractor's own list.
- On money pages, linked variations and contracts showed their English titles in Arabic.
- The link that made system pages scroll has shorter words (finding L2 remains).
