import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { waitForLockWait } from './support/lock-wait.js';
import {
  call,
  count,
  newType,
  patch,
  post,
  postgres,
  type Reply,
  resetSession,
  roleId,
  startHarness,
  stopHarness,
  TENANT,
} from './support/staff-documents-routes-harness.js';

// Each row lock of the routes, shown by a second connection that holds the competing lock: the
// request must wait for it and then see what it committed.

beforeAll(startHarness);
afterAll(stopHarness);
beforeEach(resetSession);

/**
 * Starts `request` while `hold` is uncommitted, lets the holder do `then`, commits and returns the
 * answer: the request must have been waiting all along.
 */
async function against(
  hold: (client: PoolClient) => Promise<unknown>,
  request: () => Promise<Reply>,
  then: (client: PoolClient) => Promise<unknown> = () => Promise.resolve(),
): Promise<Reply> {
  const client = await postgres.adminPool.connect();
  try {
    await client.query('begin');
    await hold(client);
    let settled = false;
    const pending = request().then((reply) => {
      settled = true;
      return reply;
    });
    await waitForLockWait(postgres.adminPool, pending);
    expect(settled).toBe(false);
    await then(client);
    await client.query('commit');
    return await pending;
  } finally {
    client.release();
  }
}

async function freshType() {
  const reply = await post('/document-types', newType(`L-${randomUUID().slice(0, 8)}`));
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}
const requirement = async (documentTypeId: string) => ({
  staffRoleId: await roleId('rigger'),
  documentTypeId,
  severity: 'advisory',
  emirateProfile: 'any',
  appliesToRegime: 'any',
});

describe('a requirement and its document type', () => {
  it('waits for a deactivation of the type, then refuses', async () => {
    const type = await freshType();
    const body = await requirement(type.id);

    const reply = await against(
      (client) => client.query(`update document_type set active = false where id = $1`, [type.id]),
      () => post('/requirements', body),
    );

    expect(reply.body.code).toBe('DOCUMENT_TYPE_NOT_APPLICABLE');
  });

  it('is seen by a deactivation that started while it was being written', async () => {
    const type = await freshType();

    const reply = await against(
      async (client) => {
        await client.query(`select 1 from document_type where id = $1 for share`, [type.id]);
        await client.query(
          `insert into document_requirement
             (tenant_id, document_type_id, origin, severity, basis, emirate_profile,
              applies_to_regime, catalogue_version)
           values ($1, $2, 'tenant', 'advisory', 'practice', 'any', 'any', 1)`,
          [TENANT, type.id],
        );
      },
      () => patch(`/document-types/${type.id}`, 1, { active: false }),
    );

    expect(reply.body.code).toBe('DOCUMENT_TYPE_LOCKED');
  });
});

describe('the tenant settings', () => {
  it('waits for another writer, then answers that the version is stale', async () => {
    const current = await call('GET', '/settings');

    // A row lock first and the change later: a write that reads without locking would have
    // passed its version check before the change and would overwrite it.
    const reply = await against(
      (client) =>
        client.query(`select 1 from compliance_settings where tenant_id = $1 for share`, [TENANT]),
      () =>
        call('PUT', '/settings', {
          body: { defaultAlertOffsetsDays: [5], expiredRepeatDays: 5, statusStaleAfterHours: 5 },
          headers: { 'if-match': current.etag ?? '' },
        }),
      (client) =>
        client.query(
          `update compliance_settings set expired_repeat_days = expired_repeat_days + 1
            where tenant_id = $1`,
          [TENANT],
        ),
    );

    expect(reply.body.code).toBe('STALE_VERSION');
  });
});

describe('creating once', () => {
  it('adds one requirement for a repeated idempotency key', async () => {
    const body = await requirement((await freshType()).id);
    const key = randomUUID();

    const first = await post('/requirements', body, key);
    const replay = await post('/requirements', body, key);

    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(first.body.id);
    expect(first.body.reevaluation).toEqual({ state: 'pending' });
    expect(
      await count('document_requirement', 'document_type_id = $1', [body.documentTypeId]),
    ).toBe(1);
  });
});

describe('a tenant type', () => {
  it('cannot claim a law', async () => {
    const reply = await post('/document-types', newType('L-LAW', { legalBasis: 'law' }));

    expect(reply.status).toBe(400);
  });
});
