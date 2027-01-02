/** Who has bid is secret in the audit trail until the opening (docs/design/audit-private-rows.md). */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findAnchor } from '../src/platform/audit/anchor-lookup.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { verifyChain } from '../src/platform/audit/chain-verifier.js';
import { createPool } from '../src/platform/database/create-pool.js';
import { Database } from '../src/platform/database/database.js';
import { closeAuthApps } from './support/auth-session-harness.js';
import { type Bidders, bidders } from './support/tender-bidders.js';
import { PROJECT, TENANT } from './support/tender-world.js';

let world: Bidders;

beforeAll(async () => {
  world = await bidders();
  await world.gulf.acknowledge(world.tenderId);
  await world.gulf.save(world.tenderId, 0, { rate: '100', method: 'Block by block' });
  const submitted = await world.gulf.submit(world.tenderId, 1);
  expect(submitted.statusCode, submitted.body).toBe(200);
});

afterAll(async () => {
  await closeAuthApps();
  await world.stop();
});

/** The bid rows of the audit as the application role reads them, acting for `partyOrgId`. */
const bidRows = (partyOrgId?: string) =>
  world.database.withScope(
    { tenantId: TENANT, projectId: PROJECT, ...(partyOrgId === undefined ? {} : { partyOrgId }) },
    async (tx) => {
      const { rows } = await tx.execute<{ action: string }>(
        sql`select action from audit_event where record_type = 'bid' order by seq`,
      );
      return rows.map((row) => row.action);
    },
  );

const record = (action: string, recordId: string) =>
  world.database.withScope({ tenantId: TENANT, projectId: PROJECT }, (tx) =>
    new AuditWriter().record(tx, {
      actorType: 'system',
      action,
      recordType: 'tender',
      recordId,
      after: { recordId },
    }),
  );

/** The chain walked as the daily verification does, signed in as the audit role. */
const verified = async () => {
  const url = new URL(world.fixture.adminPool.options.connectionString ?? '');
  url.username = 'pm_auditor';
  url.password = 'pm_auditor_dev';
  const pool = createPool(
    { url: url.toString(), poolMax: 1, connectTimeoutMs: 5_000, statementTimeoutMs: 20_000 },
    () => undefined,
  );
  const auditor = new Database(pool, 20_000);
  try {
    return await auditor.withTenant(TENANT, (tx) => verifyChain(tx, TENANT, {}));
  } finally {
    await auditor.onApplicationShutdown();
  }
};

describe('the audit of a bid before the opening', () => {
  it('is not read by the application for anyone but the company that bid', async () => {
    expect(await bidRows()).toEqual([]);
    expect(await bidRows(world.desert.orgId)).toEqual([]);
    expect(await bidRows(world.gulf.orgId)).toEqual(['bid.submitted']);
  });

  it('does not stop the chain: the next row follows the hidden one and verifies', async () => {
    await record('tender.noted', world.tenderId);

    const found = await world.database.withScope({ tenantId: TENANT, projectId: PROJECT }, (tx) =>
      findAnchor(tx, {
        action: 'tender.noted',
        recordType: 'tender',
        recordId: world.tenderId,
        after: { recordId: world.tenderId },
      }),
    );

    expect(found).toBe('match');
    expect(await verified()).toMatchObject({ ok: true });
  });

  it('cannot be opened by the application itself', async () => {
    await expect(
      world.database.withScope({ tenantId: TENANT, projectId: PROJECT }, (tx) =>
        tx.execute(
          sql`insert into audit_release (tenant_id, release_key) values (${TENANT}, ${world.tenderId})`,
        ),
      ),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });

  it('cannot be handed to another company afterwards', async () => {
    await expect(
      world.run(`update audit_event set private_org_id = null where record_type = 'bid'`),
    ).rejects.toThrow();
  });
});

describe('the audit of a bid after the opening', () => {
  it('reads like any other row, and the chain still verifies', async () => {
    await world.run('insert into audit_release (tenant_id, release_key) values ($1, $2)', [
      TENANT,
      world.tenderId,
    ]);

    expect(await bidRows()).toEqual(['bid.submitted']);
    expect(await verified()).toMatchObject({ ok: true });
  });
});
