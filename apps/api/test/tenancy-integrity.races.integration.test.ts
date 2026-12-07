import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OrganisationRepository } from '../src/modules/tenancy/repositories/organisation.repository.js';
import { ParticipantRepository } from '../src/modules/tenancy/repositories/participant.repository.js';
import type { Database } from '../src/platform/database/database.js';
import type { TenantTransaction } from '../src/platform/database/tenant-transaction.js';
import { createBarrier, createGate, settlesWithin } from './support/races.js';
import { startTenancyDatabase, type TenancyDatabase } from './support/tenancy-database.js';
import {
  contextA,
  organisationsOn,
  participantsOn,
  membersOn,
  unique,
  reasonOf,
  activeParticipantOn,
} from './support/tenancy-integrity-harness.js';

const HTTP_CONFLICT = 409;
const RACING_REQUESTS = 2;
const BARRIER_TIMEOUT_MS = 800;
const BLOCKED_PROBE_MS = 400;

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

const activeParticipant = () => activeParticipantOn(serial);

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
