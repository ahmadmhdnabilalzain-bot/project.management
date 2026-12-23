import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { InstantPosition } from '../src/platform/http/cursor/instant-position.js';
import {
  PROJECT_1,
  PROJECT_2,
  RECORD_TYPE,
  TENANT_A,
  TENANT_B,
} from './support/attachments-fixtures.js';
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

describe('the files of one record against the real database', () => {
  it('skips no file when several share one millisecond of the database clock', async () => {
    const recordId = '5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a';
    for (let i = 0; i < 3; i += 1) await db.insert({ recordId });
    await db.postgres.adminPool.query(
      `update attachments set created_at = '2026-01-05 10:00:00.123456+00' where record_id = $1`,
      [recordId],
    );
    const record = { recordType: RECORD_TYPE, recordId };
    const all = await db.repository.listByRecord(SCOPE, record, { limit: 10 });

    const seen: string[] = [];
    let after: InstantPosition | undefined;
    do {
      const [first, second] = await db.repository.listByRecord(SCOPE, record, { limit: 1, after });
      if (first !== undefined) seen.push(first.id);
      after = first && second ? { at: first.cursorAt, id: first.id } : undefined;
    } while (after !== undefined && seen.length <= all.length);

    expect(seen).toEqual(all.map((file) => file.id));
  });
});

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
