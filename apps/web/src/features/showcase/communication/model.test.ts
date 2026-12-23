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

const WEDNESDAY = 3;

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
