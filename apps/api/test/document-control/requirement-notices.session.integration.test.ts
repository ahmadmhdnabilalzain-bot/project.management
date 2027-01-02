/** Who is told that requirements were issued (design M23 section 2.2), by the real planner. */
import type { NotificationListResponse, RequirementRevision } from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { describeRequirements } from '../../src/modules/document-control/requirements/requirement.describe.js';
import { requirementIssuedNotification } from '../../src/modules/document-control/requirements/requirement.notifications.js';
import { deferredDatabase } from '../../src/platform/database/deferred-database.js';
import type { ConsumedEvent } from '../../src/platform/events/consumers/handler.js';
import { recordingLogger } from '../events/support.js';
import { IDS } from '../grants/grants-fixture.js';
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
  'foreman',
];
let revision: RequirementRevision;

beforeAll(async () => {
  await startStory();
  await seedSection();
  await join('designLead');
  await join('foreman');
  revision = await issue(85);
  await deliver();
}, 300_000);
afterAll(stopStory);

const toldOf = async (revisionSystem: string, since: Date = new Date(0)) => {
  const { rows } = await run(
    `select recipient_user_id from notification
      where record_id = $1 and type_key = 'requirement.issued' and created_at > $2`,
    [revisionSystem, since],
  );
  const told = rows.map((row) => (row as { recipient_user_id: string }).recipient_user_id);
  return EVERYBODY.filter((who) => told.includes(userOf(who)));
};

/** What the describer would show a person now, as the bell asks it. */
async function shownTo(who: Person, organisationId: string) {
  const database = deferredDatabase();
  database.bind(fixture.database);
  const describeRecords = describeRequirements(database, recordingLogger());
  const shown = await describeRecords(
    { tenantId: IDS.tenantA, userId: userOf(who), organisationId, locale: 'en' },
    [{ type: 'requirement_system', id: revision.systemId, projectId: IDS.projectA1 }],
  );
  return [...shown.values()].map((record) => record?.reference);
}

describe('an issued revision of requirements', () => {
  it('tells who may read of the client and the main contractor, and no consultant', async () => {
    expect(await toldOf(revision.systemId)).toEqual([
      'developer',
      'engineer',
      'checker',
      'manager',
    ]);
    const { rows } = await run(
      `select count(*)::int as n from notification where type_key = 'requirement.issued'`,
      [],
    );
    expect(rows).toEqual([{ n: 4 }]);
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

describe('who no longer hears or sees', () => {
  it('names nobody without the right to read as a recipient', async () => {
    const { rows } = await run(`select id from users where display_name = 'developer'`, []);
    const actor = (rows[0] as { id: string }).id;
    const envelope = { tenantId: IDS.tenantA, projectId: IDS.projectA1, actor: { id: actor } };

    const told = await fixture.database.withScope(
      { tenantId: IDS.tenantA, projectId: IDS.projectA1 },
      (tx) =>
        requirementIssuedNotification.recipients({
          tx,
          event: { envelope, payload: {} } as unknown as ConsumedEvent,
        }),
    );

    const ids = told.map((recipient) => recipient.userId);
    expect(ids).toContain(userOf('engineer'));
    expect(ids).not.toContain(userOf('foreman'));
  });

  const party = (status: string) =>
    run(`update participants set status = $1 where project_id = $2 and organisation_id = $3`, [
      status,
      IDS.projectA1,
      IDS.client,
    ]);

  it('tells nobody of a company that is suspended', async () => {
    const before = new Date();
    await party('suspended');
    const second = await issue(86, { reason: 'A correction of the loudness.' });
    await deliver();
    await party('active');

    expect(await toldOf(second.systemId, before)).toEqual(['engineer', 'checker', 'manager']);
  });

  it('shows nothing to who lost the right to read', async () => {
    expect(await shownTo('checker', IDS.contractor)).toEqual(['FA-1']);

    await run(
      `update project_member_roles set role_key = 'foreman' where project_member_id in
         (select id from project_members where user_id = $1)`,
      [userOf('checker')],
    );

    expect(await shownTo('checker', IDS.contractor)).toEqual([]);
  });

  it('shows nothing of the old company to who moved to another', async () => {
    expect(await shownTo('manager', IDS.contractor)).toEqual(['FA-1']);
    const { rows } = await run(
      `select id, organisation_id from participants
        where project_id = $1 and organisation_id <> $2 and party_type = 'enabling_contractor'`,
      [IDS.projectA1, IDS.contractor],
    );
    const other = rows[0] as { id: string; organisation_id: string };

    // A membership never moves: the old one and its seat end, and new ones are made.
    const ofManager = [userOf('manager')];
    await run(
      `delete from project_member_roles where project_member_id in
         (select id from project_members where user_id = $1)`,
      ofManager,
    );
    await run(`delete from project_members where user_id = $1`, ofManager);
    await run(`update memberships set deleted_at = now() where user_id = $1`, ofManager);
    await run(
      `insert into memberships (tenant_id, user_id, organisation_id, status)
       values ($1, $2, $3, 'active')`,
      [IDS.tenantA, userOf('manager'), other.organisation_id],
    );
    const member = randomUUID();
    await run(
      `insert into project_members (id, tenant_id, project_id, user_id, participant_id)
       values ($1, $2, $3, $4, $5)`,
      [member, IDS.tenantA, IDS.projectA1, userOf('manager'), other.id],
    );
    await run(
      `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
       values ($1, $2, 'project_manager', '{"disciplines":"all","locations":"all"}')`,
      [IDS.tenantA, member],
    );

    expect(await shownTo('manager', IDS.contractor)).toEqual([]);
    expect(await shownTo('manager', other.organisation_id)).toEqual(['FA-1']);
  });
});
