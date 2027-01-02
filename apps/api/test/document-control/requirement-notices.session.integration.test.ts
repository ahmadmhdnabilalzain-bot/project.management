/** Who is told that requirements were issued (design M23 section 2.2), by the real planner. */
import type { NotificationListResponse, RequirementRevision } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notificationDelivery } from '../support/notification-delivery.js';
import { issue, seedSection } from './requirements.fixture.js';
import {
  fixture,
  join,
  type Person,
  readOwn,
  run,
  startStory,
  stopStory,
  userOf,
} from './submittal-story.fixture.js';

const deliver = notificationDelivery(() => fixture);
const EVERYBODY: readonly Person[] = [
  'developer',
  'engineer',
  'checker',
  'manager',
  'resident',
  'designLead',
];
let revision: RequirementRevision;

beforeAll(async () => {
  await startStory();
  await seedSection();
  await join('designLead');
  revision = await issue(85);
  await deliver();
}, 300_000);
afterAll(stopStory);

describe('an issued revision of requirements', () => {
  it('tells the client and the main contractor, and nobody of the consultant', async () => {
    const { rows } = await run(
      `select recipient_user_id from notification
        where record_id = $1 and type_key = 'requirement.issued'`,
      [revision.systemId],
    );
    const told = rows.map((row) => (row as { recipient_user_id: string }).recipient_user_id);

    expect(EVERYBODY.filter((who) => told.includes(userOf(who)))).toEqual([
      'developer',
      'engineer',
      'checker',
      'manager',
    ]);
    expect(told).toHaveLength(4);
  });

  it('is shown to who was told, by its system and with its screen', async () => {
    const answer = await readOwn('engineer', '/api/v1/me/notifications');

    expect(answer.statusCode, answer.body).toBe(200);
    expect(answer.json<NotificationListResponse>().data).toContainEqual(
      expect.objectContaining({
        title: 'Requirements were issued',
        record: expect.objectContaining({
          type: 'requirement_system',
          reference: 'FA-1',
          title: 'Fire alarm',
        }) as unknown,
      }),
    );
  });
});
