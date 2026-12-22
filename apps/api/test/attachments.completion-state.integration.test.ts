import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PROJECT_1, PROJECT_2, TENANT_A, TENANT_B } from './support/attachments-fixtures.js';
import { type AttachmentsDb, startAttachmentsDb } from './support/attachments-db.js';

/** The row-level guards of a completion, against PostgreSQL: the version fence and the lease. */
let db: AttachmentsDb;

beforeAll(async () => {
  db = await startAttachmentsDb();
});

afterAll(async () => {
  await db.stop();
});

const at = (minute: number) => new Date(Date.UTC(2026, 11, 7, 10, minute));
const SCOPE = { tenantId: TENANT_A, projectId: PROJECT_1 } as const;

describe('a completion against the real database', () => {
  it('lets a same-status change fence off a change that has not applied yet', async () => {
    const row = await db.insert();
    const from = {
      ...SCOPE,
      id: row.id,
      from: 'pending_upload' as const,
      expectedRowVersion: 1,
      now: at(0),
    };

    const fence = await db.repository.transition({ ...from, to: 'pending_upload' });
    const late = await db.repository.transition({ ...from, to: 'quarantined' });

    expect(fence).toMatchObject({ status: 'pending_upload', rowVersion: 2 });
    expect(late).toBeUndefined();
  });

  it('gives the completion lease to one holder until it is released or runs out', async () => {
    const row = await db.insert();
    const claim = (expectedRowVersion: number, now: number) =>
      db.repository.claimCompletion({
        ...SCOPE,
        id: row.id,
        expectedRowVersion,
        now: at(now),
        leaseUntil: at(now + 5),
      });
    const release = (leaseUntil: Date, scope: { tenantId: string; projectId: string } = SCOPE) =>
      db.repository.releaseCompletion({ ...scope, id: row.id, leaseUntil });

    expect(await claim(1, 0)).toMatchObject({ rowVersion: 2, completionLeaseUntil: at(5) });
    expect(await claim(2, 1)).toBeUndefined();
    await release(at(4));
    await release(at(5), { tenantId: TENANT_B, projectId: PROJECT_1 });
    await release(at(5), { tenantId: TENANT_A, projectId: PROJECT_2 });
    expect(await claim(2, 1)).toBeUndefined();
    await release(at(5));
    expect(await claim(2, 1)).toMatchObject({ rowVersion: 3 });
    expect(await claim(3, 6)).toMatchObject({ rowVersion: 4 });
  });
});
