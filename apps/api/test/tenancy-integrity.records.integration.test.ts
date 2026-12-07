import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import { A, startTenancyDatabase, type TenancyDatabase } from './support/tenancy-database.js';
import { createLinkedUser } from './support/user-linking.js';
import {
  contextA,
  organisationsOn,
  usersOn,
  participantsOn,
  membersOn,
  unique,
  activeParticipantOn,
} from './support/tenancy-integrity-harness.js';

const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;
const MAX_ABAC_KEYS = 32;

let fixture: TenancyDatabase;
let adminPool: TenancyDatabase['adminPool'];
let serial: Database;

beforeAll(async () => {
  fixture = await startTenancyDatabase();
  adminPool = fixture.adminPool;
  serial = fixture.database;
});

afterAll(async () => {
  await fixture.stop();
});

const activeParticipant = () => activeParticipantOn(serial);

describe('uniques ignore soft-deleted rows', () => {
  it('a soft-deleted user frees the login identity', async () => {
    const identity = 'd1d1d1d1-0000-4000-8000-000000000001';
    const first = await createLinkedUser(usersOn(serial), contextA, unique('U'), identity);
    await expect(
      createLinkedUser(usersOn(serial), contextA, unique('U'), identity),
    ).rejects.toMatchObject({ rule: 'DUPLICATE' });

    await adminPool.query('update users set deleted_at = now() where id = $1', [first.id]);

    await expect(
      createLinkedUser(usersOn(serial), contextA, unique('U'), identity),
    ).resolves.toBeDefined();
  });

  it('a soft-deleted membership and a soft-deleted seat can be created again', async () => {
    const { organisation, user, participant } = await activeParticipant();
    const membership = await adminPool.query<{ id: string }>(
      'select id from memberships where user_id = $1 and organisation_id = $2',
      [user.id, organisation.id],
    );
    const seat = await membersOn(serial).addMember(contextA, {
      participantId: participant.id,
      userId: user.id,
    });
    await expect(
      membersOn(serial).addMember(contextA, { participantId: participant.id, userId: user.id }),
    ).rejects.toMatchObject({ rule: 'DUPLICATE' });
    await expect(
      usersOn(serial).addMembership(contextA, { userId: user.id, organisationId: organisation.id }),
    ).rejects.toMatchObject({ rule: 'DUPLICATE' });

    await adminPool.query('update project_members set deleted_at = now() where id = $1', [seat.id]);
    await adminPool.query('update memberships set deleted_at = now() where id = $1', [
      membership.rows[0]?.id,
    ]);

    await expect(
      usersOn(serial).addMembership(contextA, { userId: user.id, organisationId: organisation.id }),
    ).resolves.toBeDefined();
    await expect(
      membersOn(serial).addMember(contextA, { participantId: participant.id, userId: user.id }),
    ).resolves.toBeDefined();
  });
});

describe('role assignments', () => {
  it('a member holds a role key once (409), and a different key is fine', async () => {
    const { participant, user } = await activeParticipant();
    const seat = await membersOn(serial).addMember(contextA, {
      participantId: participant.id,
      userId: user.id,
    });

    await membersOn(serial).assignRole(contextA, { projectMemberId: seat.id, roleKey: 'foreman' });
    await expect(
      membersOn(serial).assignRole(contextA, {
        projectMemberId: seat.id,
        roleKey: 'foreman',
        abacConditions: { A3: 'MEP' },
      }),
    ).rejects.toMatchObject({ rule: 'DUPLICATE', code: 'CONFLICT', status: HTTP_CONFLICT });
    await expect(
      membersOn(serial).assignRole(contextA, {
        projectMemberId: seat.id,
        roleKey: 'site_engineer',
      }),
    ).resolves.toBeDefined();
  });

  it('refuses a role while the participant is not active (409)', async () => {
    const { participant, user } = await activeParticipant();
    const seat = await membersOn(serial).addMember(contextA, {
      participantId: participant.id,
      userId: user.id,
    });
    await participantsOn(serial).suspend(contextA, participant.id);

    await expect(
      membersOn(serial).assignRole(contextA, { projectMemberId: seat.id, roleKey: 'foreman' }),
    ).rejects.toMatchObject({ rule: 'PARTICIPANT_NOT_ACTIVE', status: HTTP_CONFLICT });
  });

  it('accepts the maximum ABAC size and refuses more keys than that', async () => {
    const { participant, user } = await activeParticipant();
    const seat = await membersOn(serial).addMember(contextA, {
      participantId: participant.id,
      userId: user.id,
    });
    const keys = (count: number) =>
      Object.fromEntries(
        Array.from({ length: count }, (_value, index) => [`k${String(index)}`, 1]),
      );

    await expect(
      membersOn(serial).assignRole(contextA, {
        projectMemberId: seat.id,
        roleKey: 'qa',
        abacConditions: keys(MAX_ABAC_KEYS),
      }),
    ).resolves.toBeDefined();
    await expect(
      membersOn(serial).assignRole(contextA, {
        projectMemberId: seat.id,
        roleKey: 'qa2',
        abacConditions: keys(MAX_ABAC_KEYS + 1),
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('error semantics: path ids are 404, body ids are 422', () => {
  const missing = '99999999-9999-4999-8999-999999999999';

  it.each([
    [
      'invite: project',
      () =>
        participantsOn(serial).invite(contextA, {
          projectId: missing,
          organisationId: A.organisation,
          partyType: 'main_contractor',
        }),
    ],
    [
      'invite: organisation',
      () =>
        participantsOn(serial).invite(contextA, {
          projectId: A.project,
          organisationId: missing,
          partyType: 'main_contractor',
        }),
    ],
    [
      'addMembership: user',
      () =>
        usersOn(serial).addMembership(contextA, {
          userId: missing,
          organisationId: A.organisation,
        }),
    ],
    [
      'addMembership: organisation',
      () => usersOn(serial).addMembership(contextA, { userId: A.user, organisationId: missing }),
    ],
    [
      'addMember: participant',
      () => membersOn(serial).addMember(contextA, { participantId: missing, userId: A.user }),
    ],
    [
      'addMember: user',
      () =>
        membersOn(serial).addMember(contextA, { participantId: A.participant, userId: missing }),
    ],
    [
      'assignRole: project member',
      () => membersOn(serial).assignRole(contextA, { projectMemberId: missing, roleKey: 'x' }),
    ],
    [
      'organisation parent on create',
      () =>
        organisationsOn(serial).create(contextA, {
          legalNameEn: 'Orphan',
          partyTypes: ['developer'],
          parentOrgId: missing,
        }),
    ],
  ])('%s (body) is 422 REFERENCE_INVALID', async (_label, attempt) => {
    await expect(attempt()).rejects.toMatchObject({
      rule: 'REFERENCE_INVALID',
      code: 'REFERENCE_INVALID',
      status: HTTP_UNPROCESSABLE,
    });
  });

  it.each([
    ['organisations.get', () => organisationsOn(serial).get(contextA, missing)],
    [
      'organisations.update',
      () => organisationsOn(serial).update(contextA, missing, { expectedVersion: 1 }),
    ],
    ['participants.accept', () => participantsOn(serial).accept(contextA, missing)],
    ['users.getUser', () => usersOn(serial).getUser(contextA, missing)],
    ['members.listRoles', () => membersOn(serial).listRoles(contextA, missing)],
  ])('%s (path) is 404 NOT_FOUND', async (_label, attempt) => {
    await expect(attempt()).rejects.toMatchObject({ code: 'NOT_FOUND', status: HTTP_NOT_FOUND });
  });
});
