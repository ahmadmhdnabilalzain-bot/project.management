/**
 * W22, meetings and actions, through real sessions: the consultant that runs the series, the
 * contractor that is invited and given an action, the client that only reads, and a company that
 * was not invited. The card never shows an action the reader's company could not open.
 */
import type { MeetingsWidget, WidgetData } from '@pm/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  asCompany,
  BASE,
  client,
  consultant,
  contractor,
  drafted,
  fixtureRun,
  inDays,
  issue,
  meeting,
  outsider,
  parsed,
  type Party,
  read,
  task,
} from './support/minutes-world.js';

async function card(who: Party): Promise<MeetingsWidget> {
  const answer = await read(who, `${BASE}/widgets/W22/data`);
  expect(answer.statusCode, answer.body).toBe(200);
  const data = answer.json<WidgetData>();
  expect(data).toMatchObject({ widgetId: 'W22', widgetVersion: 2, status: 'ready' });
  if (data.status !== 'ready') throw new Error('W22 is not ready');
  return data.data as unknown as MeetingsWidget;
}

const texts = (widget: MeetingsWidget) => widget.actions.map((action) => action.textEn);

let heldId: string;
let comingId: string;

beforeAll(async () => {
  comingId = (await meeting('CO', { close: false })).id;
  heldId = (await meeting('HE')).id;
  const page = await drafted(heldId, [
    task('Close the shaft'),
    task('Send the programme', { dueOn: inDays(5) }),
  ]);
  parsed(await issue(consultant, heldId, page.draft?.rowVersion ?? 0));
});

describe('the meetings on the card', () => {
  it('are those that name the reader and are still to be held, soonest first', async () => {
    const mine = (await card(contractor)).meetings;

    expect(mine.map((one) => one.meetingId)).toContain(comingId);
    expect(mine.map((one) => one.meetingId)).not.toContain(heldId);
    expect(mine.map((one) => one.scheduledAt)).toEqual(
      mine.map((one) => one.scheduledAt).toSorted(),
    );
    expect(mine[0]?.link).toMatch(/\/meetings\/[0-9a-f-]{36}$/);
  });

  it('are none for a company that was not invited', async () => {
    expect(await card(outsider)).toMatchObject({ meetings: [], actions: [] });
  });

  it('leave out a cancelled meeting', async () => {
    const cancelled = (await meeting('CX', { close: false })).id;
    await fixtureRun(
      `update meetings set status = 'cancelled', cancel_reason = 'Holiday' where id = $1`,
      [cancelled],
    );

    const ids = (await card(contractor)).meetings.map((one) => one.meetingId);

    expect(ids).not.toContain(cancelled);
  });
});

describe('which meetings are the reader’s', () => {
  const ids = async () => (await card(contractor)).meetings.map((one) => one.meetingId);

  it('only those that name this person', async () => {
    const named = (userId: string) =>
      fixtureRun(
        `update meeting_attendees set user_id = $1 where record_id = $2 and organisation_id = $3`,
        [userId, comingId, contractor.person.organisationId],
      );
    await named(outsider.person.userId);

    expect(await ids()).not.toContain(comingId);

    await named(contractor.person.userId);
    expect(await ids()).toContain(comingId);
  });

  it('none from a day that has passed', async () => {
    const past = (await meeting('PA', { close: false })).id;
    await fixtureRun(`update meetings set occurrence_date = $1 where id = $2`, [inDays(-1), past]);

    expect(await ids()).not.toContain(past);
  });
});

describe('the actions on the card', () => {
  it.each([
    ['the consultant that chaired', () => consultant],
    ['the contractor that has to act', () => contractor],
  ])('shows %s both, soonest due first', async (_label, who) => {
    const widget = await card(who());

    expect(texts(widget)).toEqual(['Close the shaft', 'Send the programme']);
    expect(widget.actions[0]).toMatchObject({
      dueOn: inDays(3),
      overdue: false,
      link: `/projects/${BASE.split('/').at(-1) ?? ''}/meetings/${heldId}`,
    });
    expect(widget.hasMoreActions).toBe(false);
  });

  it.each([
    ['consultant', () => consultant],
    ['contractor', () => contractor],
    ['client', () => client],
    ['outsider', () => outsider],
  ])('shows the %s the actions of the meetings its company can read', async (_label, who) => {
    const rows = await asCompany(
      who(),
      `select a.ref from meeting_actions a join meetings m on m.id = a.meeting_id order by a.ref`,
    );

    const shown = (await card(who())).actions.map((action) => action.reference);

    expect(shown.toSorted()).toEqual(rows.map((row) => row['ref']));
  });

  it.each([
    ['consultant', () => consultant],
    ['contractor', () => contractor],
  ])('opens for the %s every record a link on the card names', async (_label, who) => {
    const widget = await card(who());
    const links = [...widget.meetings, ...widget.actions].map((one) => one.link);

    expect(links.length).toBeGreaterThan(0);
    for (const link of new Set(links)) {
      const meetingUrl = `/api/v1${link}`;
      expect((await read(who(), meetingUrl)).statusCode, meetingUrl).toBe(200);
      if (widget.actions.some((action) => action.link === link)) {
        const minutes = await read(who(), `${meetingUrl}/minutes`);
        expect(minutes.statusCode, `${meetingUrl}/minutes`).toBe(200);
        expect(minutes.body).toContain('Close the shaft');
      }
    }
  });

  it('lists nothing for a client granted the action and not its meeting', async () => {
    const granted = await asCompany(client, `select ref from meeting_actions`);
    expect(granted.length).toBeGreaterThan(0);
    expect((await read(client, `${BASE}/meetings/${heldId}`)).statusCode).toBe(404);

    expect((await card(client)).actions).toEqual([]);
  });

  it('calls an action late only while it waits for the company that acts', async () => {
    await fixtureRun(`update meeting_actions set due_on = $1 where text_en = 'Close the shaft'`, [
      inDays(-1),
    ]);
    expect((await card(contractor)).actions[0]).toMatchObject({ overdue: true });

    await fixtureRun(
      `update meeting_actions set status = 'reported_done' where text_en = 'Close the shaft'`,
      [],
    );
    expect((await card(contractor)).actions[0]).toMatchObject({ overdue: false });

    await fixtureRun(
      `update meeting_actions set status = 'accepted' where text_en = 'Close the shaft'`,
      [],
    );
    expect(texts(await card(contractor))).toEqual(['Send the programme']);
  });
});

describe('a long list', () => {
  it('holds five and says that there are more', async () => {
    const another = (await meeting('LO')).id;
    const page = await drafted(
      another,
      [1, 2, 3, 4, 5, 6].map((n) => task(`Item ${n}`)),
    );
    parsed(await issue(consultant, another, page.draft?.rowVersion ?? 0));

    const widget = await card(contractor);

    expect(widget.actions).toHaveLength(5);
    expect(widget.hasMoreActions).toBe(true);
  });
});
