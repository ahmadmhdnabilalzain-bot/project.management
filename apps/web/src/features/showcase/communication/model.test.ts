import { describe, expect, it } from 'vitest';
import {
  allActions,
  carriedOver,
  followedAction,
  seesCloseout,
  seesContact,
  seesLetter,
  seesTender,
  seesTransmittal,
  tasksOfPerson,
  tuesdayAfter,
  type FollowUp,
  type Watcher,
} from './model';
import followUpSeed from 'demo-seed:30-provisional-letters.yaml';
import operationsSeed from 'demo-seed:04-operations.yaml';
import { asDate, dayFrom, resolveSeed } from '../seed';
import { ownSchema } from './own-schema';
import { operationsSchema } from './schemas';

const WEDNESDAY = '2026-12-23';

const row: FollowUp = {
  code: 'ACT-LH-1',
  meeting: 'mtg-1',
  item: 0,
  owner: 'doer',
  checker: 'checker',
  title: 'T',
  title_ar: 'T',
  check: 'tuesday',
  due_base: 'm',
  due_plus: 5,
  new_due_plus: null,
  events: [
    { kind: 'said', by: 'checker', base: 'm', plus: 0, note: null, note_ar: null, picture: null },
    {
      kind: 'flagged',
      by: 'checker',
      base: 'c',
      plus: 0,
      note: null,
      note_ar: null,
      picture: null,
    },
  ],
};

describe('the check day', () => {
  it('is_the_first_tuesday_after_the_meeting_whatever_today_is', () => {
    for (let weekday = 0; weekday < 7; weekday += 1) {
      for (let meeting = -20; meeting <= 0; meeting += 1) {
        const day = tuesdayAfter(meeting, weekday);
        expect(day - meeting).toBeGreaterThanOrEqual(1);
        expect(day - meeting).toBeLessThanOrEqual(7);
        expect((((weekday + day) % 7) + 7) % 7).toBe(2);
      }
    }
  });
});

describe('an action', () => {
  it('takes_its_state_from_what_has_happened', () => {
    expect(followedAction(row, -14, WEDNESDAY).state).toBe('flagged');
  });

  it('knows_nothing_of_a_check_that_has_not_come', () => {
    const action = followedAction(row, -1, WEDNESDAY);
    expect(action.state).toBe('open');
    expect(action.checked).toBeNull();
  });

  it('is_a_task_of_its_owner_and_of_its_checker_on_the_day', () => {
    const today = followedAction({ ...row, check: 'today', events: [] }, -7, WEDNESDAY);
    expect(tasksOfPerson('doer', [today])).toHaveLength(1);
    expect(tasksOfPerson('checker', [today])).toHaveLength(1);
    expect(tasksOfPerson('someone', [today])).toHaveLength(0);
  });

  it('comes_up_again_at_the_next_meeting_with_its_age', () => {
    const meetings = [
      { id: 'mtg-1', held_day: -14, scheduled_day: -14 },
      { id: 'mtg-2', held_day: -7, scheduled_day: -7 },
    ];
    const actions = allActions(meetings, [row], [], WEDNESDAY);
    expect(carriedOver(actions, meetings, 'mtg-2')).toEqual([{ action: actions[0], age: 7 }]);
    expect(carriedOver(actions, meetings, 'mtg-1')).toEqual([]);
  });
});

/** Two weeks of days a copy may be opened on, with a 1 January among them and after them. */
const OPENED_ON = Array.from({ length: 14 }, (_, n) => dayFrom('2026-12-21', n));

describe.each(OPENED_ON)('the example actions, opened on %s', (today) => {
  const resolve = (value: unknown) => resolveSeed(value, today, String);
  const { meetings, actions } = operationsSchema.parse(resolve(operationsSeed));
  const followUps = ownSchema.parse(resolve(followUpSeed)).provisional_action_follow_up;
  const all = allActions(meetings, followUps, actions, today);
  const isWeekend = (day: number) => [0, 6].includes(asDate(dayFrom(today, day)).getUTCDay());

  it('holds_the_weekly_meetings_on_tuesdays_a_week_apart', () => {
    const weekly = meetings.filter((m) => m.number.startsWith('MOM-LH-WPM-'));
    const days = weekly.map((m) => m.held_day ?? m.scheduled_day);
    for (const meeting of weekly) {
      const day = meeting.held_day ?? meeting.scheduled_day;
      expect(asDate(dayFrom(today, day)).getUTCDay()).toBe(2);
      expect(meeting.held_day === null ? day >= 0 : day <= 0).toBe(true);
    }
    const sorted = days.toSorted((a, b) => a - b);
    expect(sorted.slice(1).every((day, i) => [7, 14].includes(day - (sorted[i] ?? 0)))).toBe(true);
  });

  it('has_no_date_on_a_saturday_or_a_sunday', () => {
    const wrong = all.flatMap((a) =>
      [a.dueDay, a.saidDueDay, a.checkDay, a.newDueDay, a.nextCheckDay]
        .concat(a.steps.filter((s) => !['said', 'assigned'].includes(s.kind)).map((s) => s.day))
        .filter((day) => day !== null && isWeekend(day))
        .map((day) => `${a.code} ${String(day)}`),
    );
    expect(wrong).toEqual([]);
  });

  it('keeps_the_date_that_was_said_beside_the_new_one', () => {
    for (const a of all.filter((x) => x.newDueDay !== null)) {
      expect(a.dueDay).toBe(a.newDueDay);
      expect(a.saidDueDay).toBeLessThan(a.dueDay);
    }
    expect(all.filter((x) => x.newDueDay !== null).length).toBeGreaterThan(0);
  });

  it('names_the_next_check_of_whatever_is_still_to_be_checked', () => {
    for (const a of all.filter((x) => x.checker && x.state !== 'accepted')) {
      expect(a.nextCheckDay).not.toBeNull();
      expect(a.nextCheckDay).toBeGreaterThanOrEqual(0);
    }
  });

  it('has_one_action_for_one_job', () => {
    const titles = all.map((a) => a.title);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it('shows_no_tuesday_check_gone_by_without_its_record', () => {
    const unchecked = all.filter((a) => a.checker && a.state === 'overdue').map((a) => a.code);
    expect(unchecked).toEqual([]);
  });

  it.each([
    ['ACT-LH-208', 'u-dina'],
    ['ACT-LH-211', 'u-anouk'],
  ])('tells_the_whole_course_of_%s', (code, owner) => {
    const action = all.find((a) => a.code === code);
    expect(action?.featured).toBe(true);
    expect(action?.steps.map((s) => s.kind)).toEqual([
      'said',
      'assigned',
      'not_done',
      'flagged',
      'new_date',
      'done',
      'accepted',
    ]);
    const days = action?.steps.map((s) => s.day) ?? [];
    expect(days).toEqual(days.toSorted((a, b) => a - b));
    expect(action?.owner).toBe(owner);
    expect(action?.state).toBe('accepted');
    const done = action?.steps.find((s) => s.kind === 'done');
    expect(done?.day).toBeLessThanOrEqual(action?.dueDay ?? 0);
  });

  it('keeps_a_new_date_ahead_while_the_work_is_open', () => {
    const waiting = all.filter((a) => a.state === 'new_date');
    expect(waiting.length).toBeGreaterThan(0);
    for (const a of waiting) expect(a.dueDay).toBeGreaterThan(0);
  });
});

/** Monday 21 to Sunday 27 December 2026. */
const WEEK = Array.from({ length: 7 }, (_, n) => dayFrom('2026-12-21', n));

describe.each(WEEK)('the dates of meetings and requests, opened on %s', (today) => {
  const weekly = (held: number | null, scheduled: number, n: number) =>
    resolveSeed(
      { number: `MOM-LH-WPM-${String(n)}`, held_day: held, scheduled_day: scheduled },
      today,
      String,
    ) as { held_day: number | null; scheduled_day: number; scheduled_date: string };

  it('holds_the_last_weekly_meeting_on_the_last_tuesday_before_today', () => {
    const last = weekly(-2, -2, 14);
    const day = last.held_day ?? 0;
    expect(asDate(dayFrom(today, day)).getUTCDay()).toBe(2);
    expect(day).toBeLessThanOrEqual(-1);
    expect(day).toBeGreaterThanOrEqual(-7);
    expect(weekly(-9, -9, 13).held_day).toBe(day - 7);
    const next = weekly(null, 5, 15).scheduled_day;
    expect(next).toBeGreaterThanOrEqual(0);
    expect(next).toBeLessThanOrEqual(6);
    expect(weekly(null, 12, 17).scheduled_day).toBe(next + 7);
  });

  it('dates_a_request_for_information_on_working_days', () => {
    for (let offset = -30; offset <= 10; offset += 1) {
      const rfi = resolveSeed(
        { number: 'RFI-LH-1', raised_day: offset, response_due_day: offset + 7 },
        today,
        String,
      ) as { raised_date: string; response_due_date: string };
      for (const date of [rfi.raised_date, rfi.response_due_date]) {
        expect([0, 6]).not.toContain(asDate(date).getUTCDay());
      }
    }
  });
});

const client: Watcher = { side: 'client', companyId: 'dev' };
const consultant: Watcher = { side: 'consultant', companyId: 'lead' };
const contractor: Watcher = { side: 'contractor', companyId: 'gc' };
const everyone = [client, consultant, contractor];

describe('what a party may see', () => {
  it('gives_the_client_every_letter_and_others_their_own', () => {
    const letter = { from_company: 'gc', to_company: 'mep', cc_companies: [] };
    expect(everyone.map((w) => seesLetter(w, letter))).toEqual([true, false, true]);
  });

  it('keeps_a_transmittal_to_the_client_its_sender_and_its_recipients', () => {
    const transmittal = { from_company: 'mep', to_companies: ['gc'] };
    expect(everyone.map((w) => seesTransmittal(w, transmittal))).toEqual([true, false, true]);
  });

  it('shows_a_subcontractor_contact_to_the_sender_only', () => {
    const send = { from_company: 'gc' };
    expect(everyone.map((w) => seesContact(w, send))).toEqual([false, false, true]);
  });

  it('hides_a_subcontract_tender_from_client_and_consultant', () => {
    const tender = { employer_company: 'gc' };
    expect(everyone.map((w) => seesTender(w, tender))).toEqual([false, false, true]);
  });

  it('keeps_a_closeout_item_from_a_company_outside_it', () => {
    const item = { provider_company: 'mep', via_company: null, reviewer_company: 'mepc' };
    expect(everyone.map((w) => seesCloseout(w, item))).toEqual([true, false, false]);
  });
});
