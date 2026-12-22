import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseTenantAuditChain } from '../src/modules/auth-session/adapters/tenant-audit-chain.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';

let fixture: MigratedPostgres;
let chain: DatabaseTenantAuditChain;

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  chain = new DatabaseTenantAuditChain(fixture.createAppDatabase(2), new AuditWriter());
});

afterAll(async () => {
  await fixture.stop();
});

describe('auth events in the tenant audit chain, against the real database', () => {
  it('appends the event as the runtime role, chained, with the user as actor and no address', async () => {
    const tenantId = randomUUID();
    const userId = randomUUID();
    await fixture.adminPool.query(`insert into tenants (id, name) values ($1, 'Tenant A')`, [
      tenantId,
    ]);

    await chain.record(tenantId, {
      name: 'auth.login.success',
      sidHash: '0a1b2c3d',
      userId,
      tenantId,
      ipHash: 'keyed-hash-of-an-address',
      detail: { acr: '1' },
    });
    await chain.record(tenantId, { name: 'auth.logout', userId, tenantId, ipHash: 'x' });

    const { rows } = await fixture.adminPool.query(
      'select * from audit_event where tenant_id = $1 order by seq',
      [tenantId],
    );
    expect(rows).toMatchObject([
      { action: 'auth.login.success', actor_type: 'user', actor_id: userId, ip: null },
      { action: 'auth.logout', actor_type: 'user', actor_id: userId, ip: null },
    ]);
    expect(JSON.stringify(rows)).not.toContain('keyed-hash-of-an-address');
  });
});
