/**
 * W43, the latest weekly minutes, through real sessions: the consultant that issues them, the
 * contractor that is given an action, the client that holds a copy and was not invited, and a
 * company that was given nothing. The card never shows what the reader could not read itself.
 */
import type { LatestMinutesWidget, WidgetData } from '@pm/contracts';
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
  note,
  outsider,
  parsed,
  type Party,
  PROJECT,
  read,
  task,
} from './support/minutes-world.js';

async function card(who: Party): Promise<LatestMinutesWidget> {
  const answer = await read(who, `${BASE}/widgets/W43/data`);
  expect(answer.statusCode, answer.body).toBe(200);
  const data = answer.json<WidgetData>();
  expect(data).toMatchObject({ widgetId: 'W43', widgetVersion: 2, status: 'ready' });
  if (data.status !== 'ready') throw new Error('W43 is not ready');
  return data.data as unknown as LatestMinutesWidget;
}

async function issued(code: string, heldOn: string, items: object[]): Promise<string> {
  const held = (await meeting(code)).id;
  const page = await drafted(held, items);
  parsed(await issue(consultant, held, page.draft?.rowVersion ?? 0));
  await fixtureRun(`update meeting_minutes set held_on = $2 where meeting_id = $1`, [held, heldOn]);
  return held;
}

const texts = (widget: LatestMinutesWidget) => widget.actions.map((action) => action.textEn);

const decision = (textEn: string, more: object = {}) =>
  note(textEn, { kind: 'decision', decidedByPartyClass: 'consultant', ...more });

let latest: string;

beforeAll(async () => {
  expect((await card(consultant)).minutes).toBeNull();
  latest = await issued('LA', inDays(0), [
    decision('Pour on Sunday'),
    decision('Kept inside the consultant', { visibility: 'restricted' }),
    task('Send the programme', { dueOn: inDays(5) }),
    task('Close the shaft'),
  ]);
  // Issued afterwards, of an earlier meeting: it is not the latest.
  await issued('OL', inDays(-7), [task('An old action')]);
});

describe('the latest minutes', () => {
  it('are those of the meeting held last, not those issued last', async () => {
    const widget = await card(contractor);

    expect(widget.minutes).toMatchObject({
      meetingId: latest,
      titleEn: 'Weekly progress',
      heldOn: inDays(0),
      versionNo: 1,
      status: 'issued_for_comment',
      link: `/projects/${PROJECT}/meetings/${latest}`,
    });
  });

  it('lists their open actions, soonest due first, each with the company that acts', async () => {
    const widget = await card(contractor);

    expect(texts(widget)).toEqual(['Close the shaft', 'Send the programme']);
    expect(widget.actions[0]).toMatchObject({ dueOn: inDays(3), overdue: false });
    expect(widget.actions[0]?.companyName).not.toBe('');
    expect(widget.hasMoreActions).toBe(false);
  });

  it('counts only the decisions the reader’s company was given', async () => {
    expect((await card(consultant)).minutes?.decisions).toBe(2);
    expect((await card(contractor)).minutes?.decisions).toBe(1);
  });

  it('are none for a company that was given no copy', async () => {
    expect(await card(outsider)).toEqual({ minutes: null, actions: [], hasMoreActions: false });
  });

  it('give the client its copy, with no link to a meeting it cannot open', async () => {
    const copies = await asCompany(client, `select id from meeting_minutes`);
    expect(copies.length).toBeGreaterThan(0);
    expect((await read(client, `${BASE}/meetings/${latest}`)).statusCode).toBe(404);

    const widget = await card(client);

    expect(widget.minutes).toMatchObject({ meetingId: latest, link: null });
    expect(widget.actions.every((action) => action.link === null)).toBe(true);
    const actions = await asCompany(client, `select ref from meeting_actions`);
    const known = new Set(actions.map((row) => row['ref']));
    expect(widget.actions.filter((action) => !known.has(action.reference))).toEqual([]);
  });

  it('calls an action late while it waits, and drops one that was accepted', async () => {
    const set = (sql: string, values: unknown[] = []) =>
      fixtureRun(`update meeting_actions set ${sql} where text_en = 'Close the shaft'`, values);
    await set('due_on = $1', [inDays(-1)]);
    expect((await card(contractor)).actions[0]).toMatchObject({ overdue: true });

    await set(`status = 'reported_done'`);
    expect((await card(contractor)).actions[0]).toMatchObject({ overdue: false });

    await set(`status = 'accepted'`);
    expect(texts(await card(contractor))).toEqual(['Send the programme']);
  });

  it('holds five actions and says that there are more', async () => {
    await issued(
      'MA',
      inDays(1),
      [1, 2, 3, 4, 5, 6].map((n) => task(`Item ${n}`)),
    );

    const widget = await card(contractor);

    expect(widget.actions).toHaveLength(5);
    expect(widget.hasMoreActions).toBe(true);
  });
});

describe('a version with nothing the reader may read', () => {
  it('is an empty card, with no hint that it exists', async () => {
    await issued('RE', inDays(2), [note('Ours alone', { visibility: 'restricted' })]);
    const held = await asCompany(
      contractor,
      `select id from meeting_minutes where held_on = '${inDays(2)}'`,
    );
    expect(held).toHaveLength(1);

    expect(await card(contractor)).toEqual({ minutes: null, actions: [], hasMoreActions: false });
  });
});
