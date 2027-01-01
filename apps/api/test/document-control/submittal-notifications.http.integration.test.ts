/**
 * Who is told about a submittal, with the real application and the real planner: the reviewer when
 * a step waits for them, the submitter when it comes back or passes, and nobody else.
 */
import { notificationListSchema } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { describeSubmittals } from '../../src/modules/document-control/submittals/submittal.describe.js';
import { recordingLogger } from '../events/support.js';
import { IDS } from '../grants/grants-fixture.js';
import {
  BASE,
  call,
  COMMENT,
  decide,
  deliver,
  fixture,
  join,
  read,
  sendNextRevision,
  type Person,
  run,
  sent,
  startWorld,
  stopWorld,
  users,
} from '../support/submittal-world.js';

beforeAll(startWorld);
afterAll(stopWorld);

interface Notice {
  readonly typeKey: string;
  readonly record: { readonly id: string; readonly typeLabel: string; readonly deepLink: string };
  readonly title: string;
}

async function feed(who: Person, submittalId: string) {
  const response = await call(who, 'GET', '/api/v1/me/notifications?limit=50');
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{ data: Notice[] }>().data.filter((n) => n.record.id === submittalId);
}

/** Who has a row for this submittal, by type. */
async function told(submittalId: string, typeKey: string): Promise<string[]> {
  const { rows } = await run<{ recipient_user_id: string }>(
    'select recipient_user_id from notification where record_id = $1 and type_key = $2',
    [submittalId, typeKey],
  );
  const names = new Map([...users].map(([name, id]) => [id, name]));
  return rows.map((row) => names.get(row.recipient_user_id) ?? row.recipient_user_id).sort();
}

const OUTSIDERS: readonly Person[] = ['mechanical', 'rival', 'developer'];

async function expectNothingFor(people: readonly Person[], id: string): Promise<void> {
  for (const who of people) expect(await feed(who, id), who).toEqual([]);
}

describe('notifications of a submittal', () => {
  it('tell the reviewer of each step that it waits, and the submitter when it returns', async () => {
    const id = await sent();

    expect(await told(id, 'workflow.step_assigned')).toEqual(['checker']);
    expect(await feed('checker', id)).toMatchObject([
      { typeKey: 'workflow.step_assigned', title: 'A step is waiting for you' },
    ]);

    await decide('checker', id, { outcome: 'approved' });
    await deliver();

    expect(await feed('resident', id)).toMatchObject([{ typeKey: 'workflow.step_assigned' }]);
    await expectNothingFor(OUTSIDERS, id);
    // The answer is not told before the chain has ended.
    expect(await feed('engineer', id)).toEqual([]);

    await decide('resident', id, { outcome: 'revise_and_resubmit', comment: COMMENT });
    await deliver();

    expect(await told(id, 'workflow.record_returned')).toEqual(['engineer']);
    const [notice] = await feed('engineer', id);
    expect(notice).toMatchObject({ typeKey: 'workflow.record_returned' });
    expect(JSON.stringify(notice)).not.toContain(COMMENT);
    await expectNothingFor(OUTSIDERS, id);
  });

  it('tell the submitter when the review is complete', async () => {
    const id = await sent();
    await decide('checker', id, { outcome: 'approved' });
    await decide('resident', id, { outcome: 'approved' });
    await deliver();

    expect(await told(id, 'workflow.record_closed')).toEqual(['engineer']);
    expect(await feed('engineer', id)).toMatchObject([{ typeKey: 'workflow.record_closed' }]);
    await expectNothingFor(OUTSIDERS, id);
  });

  it('keep a return by the contractor’s own check inside the contractor', async () => {
    const id = await sent();
    await decide('checker', id, { outcome: 'revise_and_resubmit', comment: COMMENT });
    await deliver();

    expect(await told(id, 'workflow.record_returned')).toEqual(['engineer']);
    await expectNothingFor(['resident', ...OUTSIDERS], id);
  });
});

/** The person's trades on the project from now on. */
const moveToDisciplines = (who: Person, disciplines: 'all' | readonly string[]) =>
  run(
    `update project_member_roles r set abac_conditions = $2 from project_members m
      where r.project_member_id = m.id and m.user_id = $1`,
    [users.get(who), JSON.stringify({ disciplines, locations: 'all' })],
  );

describe('what a reader is shown of a submittal', () => {
  /** The first day on or after `days` from today, in the UAE, that is not a weekend. */
  const workingDayIn = (days: number): string => {
    const day = new Date(Date.now() + 4 * 3_600_000 + days * 86_400_000);
    while (day.getUTCDay() === 0 || day.getUTCDay() === 6) day.setUTCDate(day.getUTCDate() + 1);
    return day.toISOString().slice(0, 10);
  };
  const feedOf = async (who: Person) => {
    const response = await call(who, 'GET', '/api/v1/me/notifications?limit=50');
    // As the web reads it: a date of the wrong shape fails the whole feed, not one notice.
    return notificationListSchema.parse(response.json()).data;
  };

  it('names the day a review is due, as the contract of the feed takes a day', async () => {
    const id = await sent();
    await decide('checker', id, { outcome: 'approved' });
    await deliver();

    const notice = (await feedOf('resident')).find((n) => n.record.id === id);
    expect(notice?.record.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('names the day to send a returned one again', async () => {
    const id = await sent();
    const day = workingDayIn(9);
    await decide('checker', id, { outcome: 'approved' });
    await decide('resident', id, {
      outcome: 'revise_and_resubmit',
      comment: COMMENT,
      resubmissionDueOn: day,
    });
    await deliver();

    const returned = (await feedOf('engineer')).find(
      (n) => n.record.id === id && n.typeKey === 'workflow.record_returned',
    );
    expect(returned?.record.dueDate).toBe(day);
  });

  it('links to the screen that opens it', async () => {
    const id = await sent();

    expect(await feed('checker', id)).toMatchObject([
      { record: { deepLink: `/projects/${IDS.projectA1}/document-control/submittals/${id}` } },
    ]);
  });

  it('speaks the language the screen asks for, whatever the account is set to', async () => {
    const id = await sent();

    const response = await call('checker', 'GET', '/api/v1/me/notifications?language=ar');

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<{ data: Notice[] }>().data.find((n) => n.record.id === id)).toMatchObject({
      title: 'خطوة بانتظارك',
      record: { typeLabel: 'تقديم' },
    });
  });

  it('hides a planned notice once the reader’s own role no longer reaches its trade', async () => {
    const id = await sent();
    await decide('checker', id, { outcome: 'approved' });
    await deliver();
    expect(await feed('resident', id)).toHaveLength(1);

    await moveToDisciplines('resident', ['MEP']);
    try {
      // Row security still shows the consultant the record, and the row is still there.
      expect(await told(id, 'workflow.step_assigned')).toContain('resident');
      expect(await feed('resident', id)).toEqual([]);
    } finally {
      await moveToDisciplines('resident', 'all');
    }
  });

  it('shows nothing when asked for a company the person does not act for', async () => {
    const id = await sent();
    const describeFor = describeSubmittals(fixture.database, recordingLogger());
    const ask = async (organisationId: string) =>
      (
        await describeFor(
          {
            tenantId: IDS.tenantA,
            userId: users.get('engineer') ?? '',
            organisationId,
            locale: 'en',
          },
          [{ type: 'submittal', id, projectId: IDS.projectA1 }],
        )
      ).get(id);

    expect(await ask(IDS.contractor)).toMatchObject({ typeLabel: 'Submittal' });
    // A notice planned for another company must not be answered with this seat.
    expect(await ask(IDS.consultant)).toBeUndefined();
  });
});

async function withdraw(who: Person, id: string): Promise<void> {
  const { rowVersion } = await read(who, id);
  const response = await call(who, 'POST', `${BASE}/submittals/${id}/withdraw`, {
    version: rowVersion,
  });
  expect(response.statusCode, response.body).toBe(200);
}

const WITHDRAWN = 'workflow.record_withdrawn';

describe('a submittal withdrawn during its review', () => {
  beforeAll(() => join('manager'));

  it('is told once to who had the open step, and to nobody else', async () => {
    const id = await sent();
    await decide('checker', id, { outcome: 'approved' });
    await deliver();

    await withdraw('manager', id);
    await deliver();

    expect(await told(id, WITHDRAWN)).toEqual(['resident']);
    const notices = await feed('resident', id);
    expect(notices.filter(({ typeKey }) => typeKey === WITHDRAWN)).toMatchObject([
      { title: 'What was waiting for you has been withdrawn' },
    ]);
  });

  it('is not told when a new revision already waits for them', async () => {
    const id = await sent();
    await decide('checker', id, { outcome: 'approved' });
    await withdraw('manager', id);
    // The planner is late: by then the next revision has reached the reviewer.
    await sendNextRevision(id);
    await decide('checker', id, { outcome: 'approved' });
    await deliver();

    expect(await told(id, WITHDRAWN)).toEqual([]);
  });

  it('says nothing of a withdrawal after the answer, or of a recall', async () => {
    const answered = await sent();
    await decide('checker', answered, { outcome: 'revise_and_resubmit', comment: COMMENT });
    await withdraw('manager', answered);
    const recalled = await sent();
    const { rowVersion } = await read('engineer', recalled);
    const back = await call('engineer', 'POST', `${BASE}/submittals/${recalled}/recall`, {
      version: rowVersion,
    });
    expect(back.statusCode, back.body).toBe(200);
    await deliver();

    expect(await told(answered, WITHDRAWN)).toEqual([]);
    expect(await told(recalled, WITHDRAWN)).toEqual([]);
  });
});
