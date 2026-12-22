import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RecordGrantError } from '../../src/platform/grants/record-grant.errors.js';
import { GRANT_AUDIT_ACTIONS } from '../../src/platform/grants/record-grant.service.js';
import { IDS, newId, startGrantsFixture, type GrantsFixture } from './grants-fixture.js';
import { grantHelpers } from './grants-helpers.js';
import { SAMPLE_RECORD_TYPE } from './sample-grt-table.js';

// RecordGrantService against the real database: it calls the definer functions, audits every call in
// the same transaction, and maps each refusal to its problem code.

let fixture: GrantsFixture;
let helpers: ReturnType<typeof grantHelpers>;

beforeAll(async () => {
  fixture = await startGrantsFixture();
  helpers = grantHelpers(fixture);
});

afterAll(async () => {
  await fixture.stop();
});

const grantAs = (...args: Parameters<ReturnType<typeof grantHelpers>['grantAs']>) =>
  helpers.grantAs(...args);
const grantRows = (record: string) => helpers.grantRows(record);

describe('RecordGrantService', () => {
  const actor = { userId: IDS.user };

  async function auditedActions(record: string): Promise<string[]> {
    const { rows } = await fixture.postgres.adminPool.query<{ action: string }>(
      `select action from audit_event where record_id = $1 order by seq`,
      [record],
    );
    return rows.map((row) => row.action);
  }

  it('grants and revokes through the database functions and audits each call in the same transaction', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);

    const granted = await fixture.asParty(IDS.contractor, (tx) =>
      fixture.grants.grant(tx, actor, {
        recordType: SAMPLE_RECORD_TYPE,
        recordId: record,
        orgId: IDS.consultant,
        grantRole: 'reviewer',
      }),
    );
    const revoked = await fixture.asParty(IDS.contractor, (tx) =>
      fixture.grants.revoke(tx, actor, {
        recordType: SAMPLE_RECORD_TYPE,
        recordId: record,
        orgId: IDS.consultant,
      }),
    );

    expect(granted).toMatchObject({ orgId: IDS.consultant, grantRole: 'reviewer', changed: true });
    expect(revoked).toMatchObject({ orgId: IDS.consultant, grantRole: null, changed: true });
    expect(await auditedActions(record)).toEqual([
      GRANT_AUDIT_ACTIONS.grant,
      GRANT_AUDIT_ACTIONS.revoke,
    ]);
  });

  it('leaves neither a grant nor an audit event when the transaction fails afterwards', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);

    const attempt = fixture.asParty(IDS.contractor, async (tx) => {
      await fixture.grants.grant(tx, actor, {
        recordType: SAMPLE_RECORD_TYPE,
        recordId: record,
        orgId: IDS.consultant,
        grantRole: 'copy',
      });
      throw new Error('boom');
    });

    await expect(attempt).rejects.toThrow('boom');
    expect(await grantRows(record)).toEqual([`${IDS.contractor}:originator`]);
    expect(await auditedActions(record)).toEqual([]);
  });

  it.each([
    ['a party with no grant on the record', IDS.client, IDS.consultant, 'NOT_FOUND', 404],
    ['a caller with no participation', IDS.outsider, IDS.consultant, 'FORBIDDEN', 403],
    ['a grantee that is not a participant', IDS.contractor, IDS.outsider, 'REFERENCE_INVALID', 422],
  ] as const)('maps %s to its problem code', async (_label, caller, grantee, code, status) => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);

    const attempt = fixture.asParty(caller, (tx) =>
      fixture.grants.grant(tx, actor, {
        recordType: SAMPLE_RECORD_TYPE,
        recordId: record,
        orgId: grantee,
        grantRole: 'copy',
      }),
    );

    await expect(attempt).rejects.toBeInstanceOf(RecordGrantError);
    await expect(attempt).rejects.toMatchObject({ code, status });
    expect(await auditedActions(record)).toEqual([]);
  });

  it('maps a duplicate role, the last originator and a missing record to their own codes', async () => {
    const record = newId();
    await fixture.createNote(IDS.contractor, record);
    await grantAs(IDS.contractor, record, IDS.consultant, 'copy');

    await expect(
      fixture.asParty(IDS.contractor, (tx) =>
        fixture.grants.grant(tx, actor, {
          recordType: SAMPLE_RECORD_TYPE,
          recordId: record,
          orgId: IDS.consultant,
          grantRole: 'reviewer',
        }),
      ),
    ).rejects.toMatchObject({ code: 'GRANT_ROLE_CONFLICT', status: 422 });
    await expect(
      fixture.asParty(IDS.contractor, (tx) =>
        fixture.grants.revoke(tx, actor, {
          recordType: SAMPLE_RECORD_TYPE,
          recordId: record,
          orgId: IDS.contractor,
        }),
      ),
    ).rejects.toMatchObject({ code: 'LAST_ORIGINATOR', status: 422 });
    await expect(
      fixture.asParty(IDS.contractor, (tx) =>
        fixture.grants.grant(tx, actor, {
          recordType: SAMPLE_RECORD_TYPE,
          recordId: newId(),
          orgId: IDS.consultant,
          grantRole: 'copy',
        }),
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
  });
});
