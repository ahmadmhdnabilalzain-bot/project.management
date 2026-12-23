/**
 * Two connections: what somebody changes while a submit waits is what the submit reads. Without the
 * lock before the read, a draft goes to review without what its sender saw.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import { IDS } from '../grants/grants-fixture.js';
import { draft, fixture, send, startSubmitFixture, users } from './submittal-submit.fixture.js';

beforeAll(startSubmitFixture);

afterAll(async () => {
  await fixture.stop();
});

/** The statements of this database that are waiting for a lock. */
async function waiting(): Promise<string[]> {
  const { rows } = await fixture.postgres.adminPool.query<{ query: string }>(
    `select query from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock'`,
  );
  return rows.map((row) => row.query);
}

/** Runs `change` in an open transaction, then sends while it is still open. */
async function sendDuring(
  submittalId: string,
  change: (tx: TenantTransaction) => Promise<unknown>,
) {
  const held = Promise.withResolvers<boolean>();
  const made = Promise.withResolvers<boolean>();
  const other = fixture.asParty(IDS.contractor, async (tx) => {
    await change(tx);
    made.resolve(true);
    await held.promise;
  });
  await made.promise;
  const sent = send(submittalId).then(
    () => 'sent' as const,
    (error: unknown) => error,
  );
  let blockedOn: string;
  try {
    blockedOn = await vi.waitFor(
      async () => {
        const [query] = await waiting();
        if (query === undefined) throw new Error('nothing is waiting');
        return query;
      },
      { timeout: 5000 },
    );
  } finally {
    held.resolve(true);
    await other;
  }
  return { outcome: await sent, blockedOn };
}

const touch = (tx: TenantTransaction, revisionId: string) =>
  tx.execute(sql`update submittal_revisions set updated_at = now() where id = ${revisionId}`);

describe('a submit that meets a change', () => {
  it('reads a field cleared while it waited', async () => {
    const { submittalId, revisionId } = await draft();

    const { outcome, blockedOn } = await sendDuring(submittalId, (tx) =>
      tx.execute(
        sql`update submittal_revisions set discipline_code = null where id = ${revisionId}`,
      ),
    );

    // The revision is taken before the draft is read, not only when it is written.
    expect(blockedOn).toMatch(/from "submittal_revisions".*for update/);
    expect(outcome).toMatchObject({ name: 'StaleVersionError' });
  });

  it('reads an upload that began while it waited', async () => {
    const { submittalId, revisionId } = await draft();

    // As the upload does it: the revision is held, no version moves, a file appears.
    const { outcome } = await sendDuring(submittalId, async (tx) => {
      await tx.execute(sql`select 1 from submittal_revisions where id = ${revisionId} for update`);
      await tx.execute(sql`
        insert into grt_attachments (id, tenant_id, project_id, record_type, record_id,
          uploaded_org_id, uploaded_by, original_filename, declared_content_type, size_bytes,
          storage_key)
        values (gen_random_uuid(), ${IDS.tenantA}, ${IDS.projectA1}, 'submittal_revision',
          ${revisionId}, ${IDS.contractor}, ${users.engineer}, 'late.pdf', 'application/pdf', 10,
          ${`test/protected-${revisionId}`})`);
    });

    expect(outcome).toMatchObject({ code: 'SUBMITTAL_FILES_NOT_READY' });
  });

  it('reads the files removed while it waited', async () => {
    const { submittalId, revisionId } = await draft();

    const { outcome } = await sendDuring(submittalId, async (tx) => {
      // As the file route does it: the revision first, then the files.
      await touch(tx, revisionId);
      await tx.execute(
        sql`delete from submittal_files where submittal_revision_id = ${revisionId}`,
      );
    });

    expect(outcome).toMatchObject({ name: 'StaleVersionError' });
  });

  it('queues on the record before anything else', async () => {
    const { submittalId } = await draft();

    const { outcome, blockedOn } = await sendDuring(submittalId, (tx) =>
      tx.execute(sql`select 1 from submittals where id = ${submittalId} for update`),
    );

    expect(blockedOn).toMatch(/from "submittals".*for update/);
    expect(outcome).toBe('sent');
  });
});
