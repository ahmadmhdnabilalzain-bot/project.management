# Demo acceptance

## Rehearsal on the stand-in, 23 December

Still running; worst first.

### Urgent for the showing: waiting submittals contradict themselves

On a stand-in of `claude/p4-demo-host-final` (`d402992c`) after `data` and `age`: the Level 5 toilet core (SUB-LH-0014) says **"Review due 6 Jan 2027, 14 days left"** at the top and **"Due 18 Dec 2026, Overdue"** just below; the register says "Late by 5 days". Every aged submittal does this (checked in the database for 0014, 0031, 0041).

**Cause:** `infra/render/admin/age.sql` moves the step's `due_at` but not `submittal_revisions.review_due_on` (added by migration `0083_p_due`, whose trigger `submittal_review_due_is_kept` also forbids the change).

**Fix for the author of the host branch** (I did not push to it): after the steps are moved, also

```sql
UPDATE submittal_revisions t SET review_due_on = (t.review_due_on - w.age)::date
  FROM demo_waiting w WHERE t.id = w.revision;
```

and add `submittal_review_due_is_kept` to the guards the file switches off for its transaction. Deploy `age.sql`, then `reset` and run `age` again (a second `age` on aged data finds nothing).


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
