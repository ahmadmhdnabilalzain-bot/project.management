# Demo acceptance

## On a phone (390 px), `853e0159`: usable; a few things not to open

Written 17:08 UTC, looked only, nothing changed. Consultant and main contractor, English and Arabic, on the stand-in with the demo's records (`seed-records.js` run, `data`, `age`).

**Works:** the cards; the menu; home; both registers as stacked rows; a drawing and "Show the sheet" (fits the width, with zoom); a submittal with its drawing, marking tools and the four codes; an answered submittal with its stamped document and review sheet; "My work"; the preview lists (non-conformities, material register, requests for information, daily reports) and the sample page with its picture; the account menu. Arabic runs right to left throughout. No console error, no failed request.

**Presenter, on a phone avoid:**

1. **The bell.** It opens "My work" but not at the updates, which are far down the page: it looks as if nothing happened.
2. **Daily reports in English:** "Submitted, waiting for review" runs off the right edge and the page slides sideways (414 px wide on a 390 screen).
3. **Long registers:** pages are 4,000 to 7,500 px of scrolling. Use the search, do not scroll to find a record.
4. The project switcher shows only "Lar…" ("No …" on "My work").

Signing on a phone was not tried (look only). Smaller drawings text is unreadable until zoomed, as expected for an A1 sheet.

## Gate on `853e0159`: ready for the showing at 853e0159

Written 16:55 UTC, on a fresh stand-in from this head (`up` only; the demo's records were not loaded again, as this change is to the bar alone). Not the Render deployment.

- **The bar, passed:** 768, 834, 900, 1023, 1024 and 1440, English and Arabic: no overlap, no sideways scroll. From 834 the whole project name shows; at 768 it reads "Larkspur Heights …" in both languages. Below 1024 the person's name is in the account menu, with the company; from 1024 the bar is as before.
- **Back, passed:** after "Sign out" and after "Switch person", as each of the four people: Back once, twice and Reload show the cards; entering again works.
- **No console error, no failed request.** Phones (390) were not tested.

The results below stand for everything this head does not change.

## Gate on `fd81e247`: ready for the showing at fd81e247

Written 16:49 UTC, on the stand-in (web image from this head; api from `9a702e7e`, which this head does not change). Not the Render deployment.

- **The bar, passed:** 768, 834, 900, 1023 and 1024 in English and Arabic: no overlap, no sideways scroll; the wordmark alone below 1024, the full name from 1024. At 1440 it is unchanged (Arabic: same pixels as before).
- **Back, passed:** after "Sign out" and after "Switch person", as each of the four people: Back once, Back twice and Reload all show the cards, never an account or "Sign-in failed"; entering again from there works.
- **No console error, no failed request.**
- **Cosmetic, not blocking:** on a narrow screen in Arabic the English project name is cut at its start ("…ur Heights Tower", at 768 "…wer"; English 768 "Lar…"). Phones (390) were not tested.

## Gate on `a5d2954c` (final head), written 16:43 UTC

Own stand-in: `up`, `data`, `age`, sign-in by card. Worst first. The head has since moved to `9a702e7e`: I rebuilt its api and web on the same data and tested its change.

| # | What a client would see | Fix |
| --- | --- | --- |
| 1 | **On a tablet held upright the product name prints on top of the project switcher**, on every page, in English and Arabic: overlap 89 px at 768 wide, 69 at 834, 35 at 900; none from 1024 | Let the name keep its width and the switcher give way, or drop "– Projects" below 1024. Not in `9a702e7e` |
| 2 | Code B could not be signed as the screen offered it (`422`) | **Fixed in `9a702e7e`, tested**: the box is "Comments for the contractor", required; left empty it says so without a request; filled, it signs |
| 3 | Back, after "Sign out", can land on **"Sign-in failed. We could not sign you in. Check your connection"** (console: "Sign-in loop") | Send a signed-out visitor to the cards. **For the presenter: do not press Back after signing out** |

### The five points of the gate

1. **Story, passed** with code B and a typed comment: draft, two files, send, manager's check, two marks and a comment, signature, "Valid" for all three parties. Stamped drawing (A1, strip below) and review sheet saved, opened and looked at: both correct.
2. **Due dates, passed**: 18 aged, 4 late, none on a weekend, the two stored dates never differ. Five waiting submittals carry the same date in the register, on the record and in "My work"; the updates panel agrees where it shows a date. A waiting submittal has no printed sheet. **Holidays:** my stand-in did not run `seed-records.js` (the story stack does not; only `render_up.py` does), so it had none. The due dates on 1 January are my stand-in's, not the hosted demo's: that row is withdrawn.
3. **"Switch person", passed**: 10 of 10, each in under 1.5 s. Back never returned into an account. See row 3.
4. **Arabic and 834**: home, "My work", both registers and one record, three parties: right to left, no page scrolls sideways; see row 1. Project name, company names and one drawing title (MEP-HV-220) stay English. **Links: passed** — no link in any party's pages leads to "not found", and all 74 register links of the contractor find their record.
5. **Every page from the code** (64, three parties): no console error, no failed request. "Page not found" appears only by typing the address of a page that party may not see; no link leads there.

### Repeated on `9a702e7e` (api and web images only), passed

- Code B without a comment: the screen asks for it, nothing is sent.
- Code B with two marks and a comment, signed (SUB-LH-0027): stamped drawing and review sheet saved as consultant, contractor and developer; the same file for all three, opened and looked at, correct; signature "Valid".
- Code A once (SUB-LH-0029): the comment stays optional; signed, stamped drawing and sheet offered, signature "Valid".
- No console error, no failed request.

## Rehearsal on the stand-in, 23 December

`claude/p4-demo-host-final` at `d402992c`, after `up`, `data` and `age`, with the card sign-in, 1440, English. Finished 15:53 UTC. The branch has moved on since, to `5ee880e8`.

### Worst first

| # | What a client would see | State | Fix |
| --- | --- | --- | --- |
| 1 | **The first screen says "MubinFlow · Project Management"** (and the browser tab; in Arabic "إدارة المشاريع"). The name is "MubinFlow - Projects" (L-082); the app behind it is right | **Open at `5ee880e8`** | `demoProduct` in `infra/render/demo/theme/mubinflow-demo/login/messages/`: `Projects` and `المشاريع` |
| 2 | Aged submittals say "Review due 6 Jan, 14 days left" above "Due 18 Dec, Overdue", on screen and on the printed review sheet; some are due on 2 and 3 January, a weekend | Changed on the host branch (`dfbe6a10`, `cc3aa5ad`): **read, not run again** | The hosted demo needs the new `age.sql` on fresh data: `reset`, then `age`. Open one aged submittal afterwards |
| 3 | The developer's home says "Nothing waits for you" beside "Offers that deviate, waiting for your decision: 2" (preview data) | Open | Make one of the two agree |
| 4 | The preview "Spec vs submitted" tells the consultant 8 wait; the real register said 13 | Open | Leave the count off the preview, or match it |
| 5 | The drawings register says revision P01, updated 23 December; the sheet's title block says Rev A | Open | One of the two, in the demo data |

Smaller: the material register links two submittals that are still inside the contractor, so the consultant lands on an empty register (`48bc1734` says these are now plain text; not run again); "My work" shows preview meeting actions above the real queue, the menu there is only Home and My work (Home brings the project back), and 41 unread updates run far down the page; after an answer the step chain moves to the bottom; the stamped drawing shows a progress bar for about 4 seconds.

### What worked, with no console error or failed request

- The first clicks of all four cards: home, submittal register, drawings register, a drawing, "My work".
- A new submittal: draft, two files, submit, the manager's check, then in the consultant's "My work" and on their screen with the decision ready.
- A code C answer signed, without marks and with 2 marks and a comment: the stamped drawing, review sheet, valid signature and "send again by 30 December" reach contractor and developer.
- The saved stamped drawing and review sheet, opened and looked at: correct but for the date in row 2.
- 47 links from the example areas into the registers, as consultant: 45 reach their record; the other 2 are the ones above.
- "Switch person" and "Sign out" both lead back to the cards, and Back does not return into the account.

**Not tested:** tomorrow's clock (the stand-in's server time cannot be set), Arabic and 834 on the real server, and the links as contractor.

## The walk before it, with a faked server

Last walk: `claude/sleepy-shannon-e06a37` at `095e39f3`, 23 December, by a tester who built none of the pages. A demo build in Chromium as developer (Cedar Plateau), lead consultant (Alder and Finch) and main contractor (Ironbark): 1440 and 834 in English, 1440 in Arabic, and the clock set to 24 December 09:00, 13:00 and 20:00 in Dubai, 25 December, 3 and 20 January.

**The server was faked** (sign-in, project and one role's permissions). So the submittal register, a drawing and "My work" (the three things a client does first) were **not tested**: they need a real server with the demo's data. Someone should walk them on the hosted demo before the showing.

## Worst five

| # | Viewer and page | What is wrong | Fix proposed |
| --- | --- | --- | --- |
| 1 | Everyone, **24 December, the day of the showing**: home, programme, variations | "Days to completion 290, 10 October 2027": a Sunday | Move the completion date to a working day where it is worked out |
| 2 | Everyone, 24 December and Sundays: home | "Next authority inspection in 8 days" is 1 January, which the inspections page moves to 4 January; on a Sunday the home still says inspections "3 today" and "Workers on site today" | Fixed on `claude/p4-demo-acceptance` (#476), which this head does not hold yet: merge it |
| 3 | Everyone, Arabic: `chat/conversations`, `systems/systems/*`, `communication/transmittals`, `money/orders` | Whole chat conversations are English, and offered values, document titles and order descriptions too | Arabic text beside each in the data |
| 4 | All, 834: `quality-safety/snags`, `people/companies`, `quality-safety/permits`, `quality-safety/inspections` | Stacked rows read well and nothing is cut, but the pages are very long: the snag register is about 11,900 px for 62 rows, five to a screen. Usable with the filters, tiring without | Show 25 rows with "show more", and leave out lines that repeat on every row ("Kept by the company") |
| 5 | All, 834: home and `site/reports/*` | "Open actions from m..." is still cut, and the work lines of a daily report are clipped in their table | Let the tile title wrap; stack that table like the registers |

Also for later meetings: the demo dates itself from the day it is opened, so it always shows 290 days left and the completion date moves (10 October on 24 December, 6 November on 20 January), each time "on the baseline date".

## The earlier list, on this head

**Closed:** the marble before approval, the windows, the handover count, events on closed days, the budget against the contracts, the inspection count (the tile says work and material), one handover day, decision dates, the variations completion date ("stays", not granted), the contingency (128,000 left), "actions on your company", the door hardware waiting for its finish, the lift date, the register cut at 1440, the facts card, the tables at 834 (but for the daily report).

**Open:** the Arabic points (worst five, 3), the tile title at 834 (5), and two decision dates in the material register that fall on a Sunday (6 and 13 December).

## The clock

No console error at any time. Permits are in force by day and in the evening and none on Sunday 3 January ("The site is closed today"), something is always late, no coming meeting is called held, the last weekly meeting is one to five days old. What is wrong is in the worst five, 1 and 2.
