import { describe, expect, it } from 'vitest';
import { captureSql } from '../../../../test/support/sql-capture.js';
import { OrganisationRepository } from './organisation.repository.js';
import { ParticipantRepository } from './participant.repository.js';
import { UserRepository } from './user.repository.js';

const ID = '11111111-1111-4111-8111-111111111111';
const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const STALE_VERSION = 3;
const ACTOR = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('ParticipantRepository.transition (compare-and-set)', () => {
  it('matches on the status the caller read, so a lost race updates 0 rows and yields undefined', async () => {
    const { tx, queries } = captureSql();

    const result = await new ParticipantRepository().transition(
      tx,
      ID,
      'active',
      'suspended',
      ACTOR,
    );

    expect(result).toBeUndefined();
    const [query] = queries;
    expect(query?.sql).toContain('update "participants"');
    expect(query?.sql).toContain('"participants"."status" = $');
    expect(query?.sql).toContain('"deleted_at" is null');
    expect(query?.params).toEqual(expect.arrayContaining(['active', 'suspended', ID]));
  });
});

describe('ParticipantRepository.findByIdForShare', () => {
  it('locks the row FOR SHARE', async () => {
    const { tx, queries } = captureSql();

    await new ParticipantRepository().findByIdForShare(tx, ID);

    expect(queries[0]?.sql.endsWith('for share')).toBe(true);
  });

  it('the plain lookup takes no lock', async () => {
    const { tx, queries } = captureSql();

    await new ParticipantRepository().findById(tx, ID);

    expect(queries[0]?.sql).not.toContain('for share');
  });
});

describe('UserRepository.findActiveMembershipForShare', () => {
  it('locks the membership FOR SHARE and filters on status and soft delete', async () => {
    const { tx, queries } = captureSql();

    await new UserRepository().findActiveMembershipForShare(tx, ID, ID);

    expect(queries[0]?.sql.endsWith('for share')).toBe(true);
    expect(queries[0]?.sql).toContain('"status" = $');
    expect(queries[0]?.sql).toContain('"deleted_at" is null');
  });
});

describe('UserRepository identity index calls', () => {
  it('registers through the SECURITY DEFINER function and passes no tenant argument', async () => {
    const { tx, queries } = captureSql();

    await new UserRepository().registerIdentity(tx, ID);

    expect(queries[0]?.sql).toContain('register_identity_tenant(');
    expect(queries[0]?.params).toEqual([ID]);
  });

  it('unregisters through its function with the identity only', async () => {
    const { tx, queries } = captureSql();

    await new UserRepository().unregisterIdentity(tx, ID);

    expect(queries[0]?.sql).toContain('unregister_identity_tenant(');
    expect(queries[0]?.params).toEqual([ID]);
  });

  it('linking only succeeds for a user without an identity', async () => {
    const { tx, queries } = captureSql();

    const result = await new UserRepository().linkIdentity(tx, ID, ID);

    expect(result).toBeUndefined();
    expect(queries[0]?.sql).toContain('"identity_id" is null');
    expect(queries[0]?.sql).toContain('"deleted_at" is null');
  });
});

describe('OrganisationRepository.update', () => {
  it('compares and sets on version: a stale version updates 0 rows and yields undefined', async () => {
    const { tx, queries } = captureSql();

    const result = await new OrganisationRepository().update(tx, ID, STALE_VERSION, ACTOR, {
      legalNameEn: 'New',
    });

    expect(result).toBeUndefined();
    const [query] = queries;
    expect(query?.sql).toContain('"organisations"."version" = $');
    expect(query?.sql).toContain('"version" = "organisations"."version" + 1');
    expect(query?.sql).toContain('"deleted_at" is null');
    expect(query?.params).toEqual(expect.arrayContaining([ID, STALE_VERSION]));
  });

  it('PATCH: writes only the fields given and writes an explicit null', async () => {
    const { tx, queries } = captureSql();

    await new OrganisationRepository().update(tx, ID, 1, ACTOR, {
      legalNameAr: null,
      legalNameEn: undefined,
    });

    const [query] = queries;
    const text = query?.sql ?? '';
    const setClause = text.slice(text.indexOf(' set '), text.indexOf(' where '));
    expect(setClause).toContain('"legal_name_ar" = $');
    expect(setClause).not.toContain('"legal_name_en"');
    expect(setClause).not.toContain('"trn"');
    expect(setClause).not.toContain('"parent_org_id"');
    expect(query?.params).toContain(null);
  });

  it('takes a transaction-scoped advisory lock keyed by namespace and tenant', async () => {
    const { tx, queries } = captureSql();

    await new OrganisationRepository().lockHierarchy(tx, TENANT);

    expect(queries[0]?.sql).toContain('pg_advisory_xact_lock(');
    expect(queries[0]?.sql).toContain('hashtext(');
    expect(queries[0]?.params).toEqual([expect.any(Number), TENANT]);
  });
});
