import { isRecordOnlyOrganisation, PARTY_TYPES, type PartyType } from '@pm/contracts';
import type { PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import { settlesWithin } from './support/races.js';
import {
  startTenancyDatabase,
  TENANT_A,
  type TenancyDatabase,
} from './support/tenancy-database.js';
import { contextA, organisationsOn, unique, usersOn } from './support/tenancy-integrity-harness.js';

const BLOCKED_PROBE_MS = 400;
const RECORD_ONLY = ['domestic_subcontractor'] as const;
const MEMBERSHIP_GUARD = 'memberships_organisation_takes_logins';
const ORGANISATION_GUARD = 'organisations_record_only_has_no_members';

let fixture: TenancyDatabase;
let parallel: Database;

beforeAll(async () => {
  fixture = await startTenancyDatabase();
  parallel = fixture.concurrentDatabase;
});

afterAll(async () => {
  await fixture.stop();
});

async function organisationWithUser() {
  const organisation = await organisationsOn(fixture.database).create(contextA, {
    legalNameEn: unique('Contractor'),
    partyTypes: ['main_contractor'],
  });
  const user = await usersOn(fixture.database).createUser(contextA, {
    displayName: unique('User'),
  });
  return { organisation, user };
}

const link = (db: Database, userId: string, organisationId: string) =>
  usersOn(db).addMembership(contextA, { userId, organisationId });

const becomeRecordOnly = (db: Database, id: string) =>
  organisationsOn(db).update(contextA, id, {
    partyTypes: [...RECORD_ONLY],
    expectedVersion: 1,
  });

const insertMembership = (client: PoolClient, userId: string, organisationId: string) =>
  client.query(
    'insert into memberships (tenant_id, user_id, organisation_id) values ($1, $2, $3)',
    [TENANT_A, userId, organisationId],
  );

const setRecordOnly = (client: PoolClient, organisationId: string) =>
  client.query('update organisations set party_types = $1 where id = $2', [
    [...RECORD_ONLY],
    organisationId,
  ]);

/** Runs `first` in an open transaction, starts `second`, checks that it waits, then commits. */
async function raceBehind<T>(
  first: (client: PoolClient) => Promise<unknown>,
  second: () => Promise<T>,
): Promise<PromiseSettledResult<T>> {
  const client = await fixture.adminPool.connect();
  try {
    await client.query('begin');
    await first(client);
    const work = second();
    const outcome = Promise.allSettled([work]);
    await expect(settlesWithin(work, BLOCKED_PROBE_MS)).resolves.toBe('blocked');
    await client.query('commit');
    const [result] = await outcome;
    return result;
  } finally {
    client.release();
  }
}

describe('a record-only organisation has no logins', () => {
  it('the database decides record-only as the catalogue does, for every type and pair', async () => {
    const lists: PartyType[][] = PARTY_TYPES.flatMap((first) =>
      PARTY_TYPES.map((second) => [first, second]),
    );
    const { rows } = await fixture.adminPool.query<{ record_only: boolean }>(
      `select organisation_is_record_only(array(select jsonb_array_elements_text(entry.types))) as record_only
         from jsonb_array_elements($1::jsonb) with ordinality as entry(types, position)
        order by entry.position`,
      [JSON.stringify(lists)],
    );
    const disagreements = lists.filter(
      (types, index) => rows[index]?.record_only !== isRecordOnlyOrganisation(types),
    );

    expect(rows).toHaveLength(lists.length);
    expect(disagreements).toEqual([]);
  });

  it('refuses to turn an organisation with a user into a subcontractor', async () => {
    const { organisation, user } = await organisationWithUser();
    await link(fixture.database, user.id, organisation.id);

    await expect(becomeRecordOnly(fixture.database, organisation.id)).rejects.toMatchObject({
      rule: 'RECORD_ONLY_PARTICIPANT',
    });
  });

  it('is also held by the database, whoever writes', async () => {
    const { organisation, user } = await organisationWithUser();
    const client = await fixture.adminPool.connect();
    try {
      await insertMembership(client, user.id, organisation.id);
      await expect(setRecordOnly(client, organisation.id)).rejects.toMatchObject({
        constraint: ORGANISATION_GUARD,
      });
      await client.query('update memberships set deleted_at = now() where user_id = $1', [user.id]);
      await setRecordOnly(client, organisation.id);
      await expect(
        client.query('update memberships set deleted_at = null where user_id = $1', [user.id]),
      ).rejects.toMatchObject({ constraint: MEMBERSHIP_GUARD });
      const other = await organisationWithUser();
      await expect(insertMembership(client, other.user.id, organisation.id)).rejects.toMatchObject({
        constraint: MEMBERSHIP_GUARD,
      });
    } finally {
      client.release();
    }
  });

  describe('under concurrency', () => {
    it('a membership waits for a change of party types in flight, then is refused', async () => {
      const { organisation, user } = await organisationWithUser();

      const result = await raceBehind(
        (client) => setRecordOnly(client, organisation.id),
        () => link(parallel, user.id, organisation.id),
      );

      expect(result).toMatchObject({
        status: 'rejected',
        reason: { rule: 'RECORD_ONLY_PARTICIPANT' },
      });
    });

    it('a change of party types waits for a membership in flight, then is refused', async () => {
      const { organisation, user } = await organisationWithUser();

      const result = await raceBehind(
        (client) => insertMembership(client, user.id, organisation.id),
        () => becomeRecordOnly(parallel, organisation.id),
      );

      expect(result).toMatchObject({
        status: 'rejected',
        reason: { rule: 'RECORD_ONLY_PARTICIPANT' },
      });
    });

    it('the database alone serialises the two writers', async () => {
      const { organisation, user } = await organisationWithUser();
      const second = await fixture.adminPool.connect();
      try {
        const result = await raceBehind(
          (client) => insertMembership(client, user.id, organisation.id),
          () => setRecordOnly(second, organisation.id),
        );
        expect(result).toMatchObject({
          status: 'rejected',
          reason: { constraint: ORGANISATION_GUARD },
        });
      } finally {
        second.release();
      }
    });
  });
});
