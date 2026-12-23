# Working calendar: the weekend and public holidays

Due dates of review steps and the meeting generator count working days from the installation's
calendar. A new installation has Saturday and Sunday off and **no holidays**, so an operator enters
them. UAE holidays follow the lunar calendar: enter each when it is announced, and the lunar ones
ahead of time as expected dates if the site plans around them.

## Command

Run it in the API container, which has the environment it reads. It uses the application's own
database login.

```sh
node dist/platform/calendar/cli/manage-calendar.js list
node dist/platform/calendar/cli/manage-calendar.js set-weekend --days 6,7
node dist/platform/calendar/cli/manage-calendar.js add-holiday \
  --date 2027-12-02 --name-en "National Day" --name-ar "اليوم الوطني"
node dist/platform/calendar/cli/manage-calendar.js remove-holiday --date 2027-12-02
```

From a source checkout, `pnpm --filter @pm/api run calendar <arguments>` does the same.

- **Every change is a dry run.** It says what it would do and writes nothing. Repeat it with
  `--execute` to act.
- `--days` lists the days off from 1 (Monday) to 7 (Sunday), at most six, or `none`.
- A holiday is one date. Enter each day of a longer holiday.
- `--announced` records that an authority announced the date. Without it the date counts as a
  holiday and is marked unconfirmed. Running `add-holiday` again for the same date changes its names
  or records the announcement. To take an announcement back, remove the date and add it again.
- A moved holiday is a `remove-holiday` and an `add-holiday`.
- Names are 1 to 120 characters on one line. Do not write amounts or people's names in them.

Exit code 0: done, or nothing to change. 2: the command was not understood and nothing was
connected to. 1: it could not be done; the log says why.

Each change adds one `calendar.*` entry to the audit chain, with a system actor. The entry holds
hashes of the old and new values, and the log line of the run holds the date or the days. Keep the
log if you need to show later which date changed.

## What a change does to work already running

| Already there | After the change |
| --- | --- |
| A review step that is open: its due date, reminders and escalations | **Not moved.** They were fixed when the step opened |
| A step that opens later, a new review cycle included | Counts with the new calendar |
| A meeting already generated, and its mark that it needs moving | Unchanged. Look at meetings on the new date and reschedule them |
| A meeting generated later | Uses the new calendar |
| A locked programme baseline | Keeps the calendar it was locked with |

So enter a holiday as soon as it is announced. There is no command that recalculates a due date
that is already set.
