import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OrganisationRepository } from '../src/modules/tenancy/repositories/organisation.repository.js';
import { ParticipantRepository } from '../src/modules/tenancy/repositories/participant.repository.js';
import { ProjectMemberRepository } from '../src/modules/tenancy/repositories/project-member.repository.js';
import { UserRepository } from '../src/modules/tenancy/repositories/user.repository.js';
import { OrganisationService } from '../src/modules/tenancy/services/organisation.service.js';
import { ParticipantService } from '../src/modules/tenancy/services/participant.service.js';
import { ProjectMemberService } from '../src/modules/tenancy/services/project-member.service.js';
import { UserService } from '../src/modules/tenancy/services/user.service.js';
import type { Database } from '../src/platform/database/database.js';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import { createBarrier, createGate, settlesWithin } from './support/races.js';
import {
  A,
  startTenancyDatabase,
  type TenancyDatabase,
  TENANT_A,
} from './support/tenancy-database.js';
import { createFakeLogger } from './support/tenancy-fakes.js';

const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;
const RACING_REQUESTS = 2;
const BARRIER_TIMEOUT_MS = 800;
const BLOCKED_PROBE_MS = 400;
const MAX_ABAC_KEYS = 32;

let fixture: TenancyDatabase;
let adminPool: TenancyDatabase['adminPool'];
let serial: Database;
let parallel: Database;

beforeAll(async () => {
  fixture = await startTenancyDatabase();
  adminPool = fixture.adminPool;
  serial = fixture.database;
  parallel = fixture.concurrentDatabase;
});

afterAll(async () => {
  await fixture.stop();
});

const logger = createFakeLogger().logger;
const contextA = { tenantId: TENANT_A, actorUserId: A.user };
const organisationRepository = new OrganisationRepository();
const userRepository = new UserRepository();
const participantRepository = new ParticipantRepository();
const memberRepository = new ProjectMemberRepository();

const organisationsOn = (db: Database, repository = organisationRepository) =>
  new OrganisationService(db, repository, logger);
const usersOn = (db: Database) =>
  new UserService(db, userRepository, organisationRepository, logger);
const participantsOn = (db: Database, repository = participantRepository) =>
  new ParticipantService(db, repository, organisationRepository, logger);
const membersOn = (db: Database) =>
  new ProjectMemberService(db, memberRepository, participantRepository, userRepository, logger);

let counter = 0;
const unique = (label: string) => `${label} ${String(++counter)}`;

/** A fresh organisation, user (with membership) and an active participant on tenant A's project. */
async function activeParticipant() {
  const organisation = await organisationsOn(serial).create(contextA, {
    legalNameEn: unique('Org'),
    partyTypes: ['subcontractor', 'consultant'],
  });
  const user = await usersOn(serial).createUser(contextA, { displayName: unique('User') });
  await usersOn(serial).addMembership(contextA, {
    userId: user.id,
    organisationId: organisation.id,
  });
  const invited = await participantsOn(serial).invite(contextA, {
    projectId: A.project,
    organisationId: organisation.id,
    partyType: 'subcontractor',
  });
  const participant = await participantsOn(serial).accept(contextA, invited.id);
  return { organisation, user, participant };
}

/** Why the losing request failed. */
function reasonOf(outcomes: readonly PromiseSettledResult<unknown>[]): unknown {
  const lost = outcomes.find(
    (outcome): outcome is PromiseRejectedResult => outcome.status === 'rejected',
  );
  return lost?.reason;
}

class GatedParticipantRepository extends ParticipantRepository {
  constructor(private readonly gate: () => Promise<void>) {
    super();
  }

  override async findById(tx: TenantTransaction, id: string) {
    const row = await super.findById(tx, id);
    await this.gate();
    return row;
  }
}

describe('participant transitions are compare-and-set', () => {
  it.each(['suspend', 'remove'] as const)(
    'two concurrent %s calls from active: exactly one wins, the other gets 409 ILLEGAL_TRANSITION',
    async (action) => {
      const { participant } = await activeParticipant();
      // Both requests read "active" before either writes.
      const service = participantsOn(
        parallel,
        new GatedParticipantRepository(createBarrier(RACING_REQUESTS, BARRIER_TIMEOUT_MS)),
      );

      const outcomes = await Promise.allSettled([
        service[action](contextA, participant.id),
        service[action](contextA, participant.id),
      ]);

      const won = outcomes.filter((outcome) => outcome.status === 'fulfilled');
      const lost = outcomes.filter((outcome) => outcome.status === 'rejected');
      expect(won).toHaveLength(1);
      expect(lost).toHaveLength(1);
      expect(reasonOf(outcomes)).toMatchObject({
        rule: 'ILLEGAL_TRANSITION',
        code: 'CONFLICT',
        status: HTTP_CONFLICT,
      });
      const { rows } = await adminPool.query<{ version: number }>(
        'select version from participants where id = $1',
        [participant.id],
      );
      expect(rows[0]?.version).toBe(participant.version + 1);
    },
  );
});

describe('organisation parent cycles are race-free', () => {
  class GatedOrganisationRepository extends OrganisationRepository {
    constructor(private readonly gate: () => Promise<void>) {
      super();
    }

    override async update(...args: Parameters<OrganisationRepository['update']>) {
      await this.gate();
      return super.update(...args);
    }
  }

  it('A under B and B under A at once: one update succeeds, the other fails with PARENT_CYCLE', async () => {
    const first = await organisationsOn(serial).create(contextA, {
      legalNameEn: unique('X'),
      partyTypes: ['developer'],
    });
    const second = await organisationsOn(serial).create(contextA, {
      legalNameEn: unique('Y'),
      partyTypes: ['developer'],
    });
    // Both have walked the tree and found no cycle before either writes (unless a lock serialises them).
    const service = organisationsOn(
      parallel,
      new GatedOrganisationRepository(createBarrier(RACING_REQUESTS, BARRIER_TIMEOUT_MS)),
    );

    const outcomes = await Promise.allSettled([
      service.update(contextA, first.id, { parentOrgId: second.id, expectedVersion: 1 }),
      service.update(contextA, second.id, { parentOrgId: first.id, expectedVersion: 1 }),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    expect(reasonOf(outcomes)).toMatchObject({ rule: 'PARENT_CYCLE' });
    const { rows } = await adminPool.query<{ id: string; parent_org_id: string | null }>(
      'select id, parent_org_id from organisations where id = any ($1::uuid[])',
      [[first.id, second.id]],
    );
    expect(rows.filter((row) => row.parent_org_id !== null)).toHaveLength(1);
  });
});

describe('addMember cannot race a suspend', () => {
  class HoldingParticipantRepository extends ParticipantRepository {
    constructor(private readonly hold: () => Promise<void>) {
      super();
    }

    override async transition(...args: Parameters<ParticipantRepository['transition']>) {
      const row = await super.transition(...args);
      await this.hold();
      return row;
    }
  }

  it('waits for an uncommitted suspend, then sees it and refuses with PARTICIPANT_NOT_ACTIVE', async () => {
    const { participant, user } = await activeParticipant();
    const gate = createGate();
    const suspending = participantsOn(
      parallel,
      new HoldingParticipantRepository(gate.hold),
    ).suspend(contextA, participant.id);
    await gate.reached;

    const adding = membersOn(parallel).addMember(contextA, {
      participantId: participant.id,
      userId: user.id,
    });
    const whileHeld = await settlesWithin(adding, BLOCKED_PROBE_MS);
    gate.release();
    await suspending;

    // FOR SHARE makes the reader wait for the writer; a plain read would have let the member in.
    expect(whileHeld).toBe('blocked');
    await expect(adding).rejects.toMatchObject({
      rule: 'PARTICIPANT_NOT_ACTIVE',
      status: HTTP_CONFLICT,
    });
    const { rows } = await adminPool.query(
      'select 1 from project_members where participant_id = $1',
      [participant.id],
    );
    expect(rows).toHaveLength(0);
  });
});

describe('uniques ignore soft-deleted rows', () => {
  it('a soft-deleted user frees the login identity', async () => {
    const identity = 'd1d1d1d1-0000-4000-8000-000000000001';
    const first = await usersOn(serial).createUser(contextA, {
      displayName: unique('U'),
      identityId: identity,
    });
    await expect(
      usersOn(serial).createUser(contextA, { displayName: unique('U'), identityId: identity }),
    ).rejects.toMatchObject({ rule: 'DUPLICATE' });

    await adminPool.query('update users set deleted_at = now() where id = $1', [first.id]);

    await expect(
      usersOn(serial).createUser(contextA, { displayName: unique('U'), identityId: identity }),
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
          partyType: 'contractor',
        }),
    ],
    [
      'invite: organisation',
      () =>
        participantsOn(serial).invite(contextA, {
          projectId: A.project,
          organisationId: missing,
          partyType: 'contractor',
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
      code: 'VALIDATION_FAILED',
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

describe('organisation PATCH, identity and party types', () => {
  it('leaves omitted fields alone and clears a field set to null', async () => {
    const created = await organisationsOn(serial).create(contextA, {
      legalNameEn: unique('Patch'),
      legalNameAr: 'اسم',
      trn: '100000000000003',
      emirate: 'dubai',
      partyTypes: ['developer'],
    });

    const renamed = await organisationsOn(serial).update(contextA, created.id, {
      legalNameEn: 'Renamed',
      expectedVersion: created.version,
    });
    expect(renamed).toMatchObject({
      legalNameEn: 'Renamed',
      legalNameAr: 'اسم',
      trn: '100000000000003',
      emirate: 'dubai',
      partyTypes: ['developer'],
    });

    const cleared = await organisationsOn(serial).update(contextA, created.id, {
      legalNameAr: null,
      expectedVersion: renamed.version,
    });
    expect(cleared).toMatchObject({
      legalNameAr: null,
      legalNameEn: 'Renamed',
      trn: '100000000000003',
    });
  });

  it('a trade licence number is unique per emirate among live organisations (409)', async () => {
    const licence = unique('LIC');
    const base = { partyTypes: ['contractor' as const], tradeLicenceNo: licence };
    const first = await organisationsOn(serial).create(contextA, {
      ...base,
      legalNameEn: unique('Lic'),
      emirate: 'dubai',
    });

    await expect(
      organisationsOn(serial).create(contextA, {
        ...base,
        legalNameEn: unique('Lic'),
        emirate: 'dubai',
      }),
    ).rejects.toMatchObject({ rule: 'DUPLICATE', code: 'CONFLICT', status: HTTP_CONFLICT });
    await expect(
      organisationsOn(serial).create(contextA, {
        ...base,
        legalNameEn: unique('Lic'),
        emirate: 'sharjah',
      }),
    ).resolves.toBeDefined();
    const other = await organisationsOn(serial).create(contextA, {
      ...base,
      tradeLicenceNo: unique('LIC'),
      legalNameEn: unique('Lic'),
      emirate: 'dubai',
    });
    await expect(
      organisationsOn(serial).update(contextA, other.id, {
        tradeLicenceNo: licence,
        expectedVersion: other.version,
      }),
    ).rejects.toMatchObject({ rule: 'DUPLICATE', status: HTTP_CONFLICT });

    await adminPool.query('update organisations set deleted_at = now() where id = $1', [first.id]);
    await expect(
      organisationsOn(serial).update(contextA, other.id, {
        tradeLicenceNo: licence,
        expectedVersion: other.version,
      }),
    ).resolves.toBeDefined();
  });

  it('organisations without a licence number are not constrained', async () => {
    const make = () =>
      organisationsOn(serial).create(contextA, {
        legalNameEn: unique('NoLic'),
        partyTypes: ['supplier'],
        emirate: 'dubai',
      });

    await make();
    await expect(make()).resolves.toBeDefined();
  });

  it('invite refuses a party type the organisation does not declare (422 VALIDATION_FAILED)', async () => {
    const organisation = await organisationsOn(serial).create(contextA, {
      legalNameEn: unique('Only contractor'),
      partyTypes: ['contractor'],
    });

    await expect(
      participantsOn(serial).invite(contextA, {
        projectId: A.project,
        organisationId: organisation.id,
        partyType: 'consultant',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', status: HTTP_UNPROCESSABLE });
  });
});
