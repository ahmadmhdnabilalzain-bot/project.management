/**
 * A submittal that comes back after its company handed it over: the company that holds it now is
 * told and finds it in My Work. Real sessions, real hand-over, the real planner.
 */
import type { WorkItemListResponse, NotificationListResponse } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS } from './grants/grants-fixture.js';
import { hostedByTheConsultant } from './support/hosted-by.js';
import {
  BASE,
  call,
  decide,
  deliver,
  fixture,
  join,
  run,
  SECOND_CONTRACTOR,
  sent,
  startWorld,
  stopWorld,
  userOf,
  type Person,
} from './support/submittal-world.js';

const RETURN = { outcome: 'revise_and_resubmit', comment: 'Send the test report.' };

async function get<T>(who: Person, path: string): Promise<T> {
  const response = await call(who, 'GET', path);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<T>();
}

const returnedTo = async (who: Person): Promise<string[]> =>
  (await get<NotificationListResponse>(who, '/api/v1/me/notifications')).data
    .filter((item) => item.typeKey === 'submittal.returned_to_holder')
    .map((item) => item.record.id);

const waitingFor = async (who: Person): Promise<string[]> =>
  (await get<WorkItemListResponse>(who, '/api/v1/me/work-items')).data
    .filter((item) => item.kind === 'resubmitReturned')
    .map((item) => item.record.id);

let underReview: string;
let returnedBefore: string;

beforeAll(async () => {
  await startWorld();
  await join('lead');
  await join('rivalManager');
  // Only the host or a main contractor may receive records.
  await run(`update participants set party_type = 'main_contractor' where organisation_id = $1`, [
    SECOND_CONTRACTOR,
  ]);
  underReview = await sent();
  returnedBefore = await sent();
  for (const id of [underReview, returnedBefore]) {
    await decide('checker', id, { outcome: 'approved' });
  }
  await deliver();
  await decide('resident', returnedBefore, RETURN);
  await deliver();
  await hostedByTheConsultant(fixture.postgres.adminPool);
  const { rows } = await run<{ id: string }>(
    `select id from participants where organisation_id = $1 and project_id = $2`,
    [IDS.contractor, IDS.projectA1],
  );
  const removed = await call('lead', 'POST', `${BASE}/participants/${rows[0]?.id}/removal`, {
    body: { reason: 'Left the project.', handOverTo: SECOND_CONTRACTOR },
  });
  expect(removed.statusCode, removed.body).toBe(200);
  await deliver();
}, 300_000);

afterAll(stopWorld);

describe('a submittal that comes back to a company that received it', () => {
  it('that had come back already waits in the My Work of the receiver', async () => {
    expect(await waitingFor('rivalManager')).toEqual([returnedBefore]);
  });

  it('that comes back afterwards is told to the company that holds it, and waits there', async () => {
    await decide('resident', underReview, RETURN);
    await deliver();

    expect(await returnedTo('rivalManager')).toEqual([underReview]);
    expect(await waitingFor('rivalManager')).toContain(underReview);
    // Nobody outside the company that holds it hears this.
    for (const other of ['resident', 'lead', 'developer'] as const) {
      expect(await returnedTo(other)).toEqual([]);
    }
    const { rows } = await run<{ id: string }>(
      `select recipient_user_id as id from notification
        where type_key = 'submittal.returned_to_holder'`,
    );
    // The two people of that company, and no one else.
    expect(rows.map((row) => row.id).sort()).toEqual(
      [userOf('rival'), userOf('rivalManager')].sort(),
    );
  });
});
