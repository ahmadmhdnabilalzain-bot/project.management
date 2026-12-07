import { workflowClosedV1, defineEventContract } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { runWithRequestContext } from '../context/request-context.js';
import type { TenantTransaction } from '../database/tenant-transaction.js';
import { EventError } from './errors.js';
import { Outbox } from './outbox.js';

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const NOW = new Date('2026-12-07T12:00:00.000Z');

interface InsertedRow {
  readonly eventType: string;
  readonly tenantId: string;
  readonly payload: Record<string, unknown>;
  readonly correlationId: string;
  readonly occurredAt: Date;
  readonly causationId: string | null;
  readonly [key: string]: unknown;
}

/** A transaction double: `execute` answers the tenant-setting probe, `insert` records rows. */
function fakeTransaction(databaseTenant: string | null): {
  tx: TenantTransaction;
  inserted: InsertedRow[];
} {
  const inserted: InsertedRow[] = [];
  const tx = {
    execute: () => Promise.resolve({ rows: [{ tenant: databaseTenant }] }),
    insert: () => ({
      values: (row: InsertedRow) => {
        inserted.push(row);
        return Promise.resolve();
      },
    }),
  } as unknown as TenantTransaction;
  return { tx, inserted };
}

const input = {
  aggregateId: '22222222-2222-4222-8222-222222222222',
  aggregateVersion: 3,
  actor: { type: 'system' } as const,
  payload: {
    workflow_instance_id: '33333333-3333-4333-8333-333333333333',
    record_ref: { type: 'submittal', id: '44444444-4444-4444-8444-444444444444' },
    template_key: '02.submittal_review',
    outcome: 'approved' as const,
    cycle: 1,
  },
};

const outbox = new Outbox({ clock: { now: () => NOW } });
const inTenant = <T>(run: () => Promise<T>): Promise<T> =>
  runWithRequestContext({ requestId: 'req-42', tenantId: TENANT }, run);

const codeOf = async (attempt: Promise<unknown>): Promise<string> => {
  try {
    await attempt;
  } catch (error) {
    return error instanceof EventError ? error.code : `not an EventError: ${String(error)}`;
  }
  return 'no error';
};

describe('Outbox.emit', () => {
  it('inserts one row with the contract type, bound tenant, request id and clock time', async () => {
    const { tx, inserted } = fakeTransaction(TENANT);

    const eventId = await inTenant(() => outbox.emit(tx, workflowClosedV1, input));

    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      id: eventId,
      eventType: 'workflow.closed.v1',
      aggregateType: 'workflow_instance',
      aggregateVersion: 3,
      tenantId: TENANT,
      correlationId: 'req-42',
      occurredAt: NOW,
      causationId: null,
      actorType: 'system',
      actorId: null,
    });
  });

  it('refuses to run outside a tenant transaction: no request tenant, or no database setting', async () => {
    const { tx, inserted } = fakeTransaction(TENANT);
    const noSetting = fakeTransaction(null);

    expect(await codeOf(outbox.emit(tx, workflowClosedV1, input))).toBe(
      'OUTBOX_OUTSIDE_TENANT_TRANSACTION',
    );
    expect(await codeOf(inTenant(() => outbox.emit(noSetting.tx, workflowClosedV1, input)))).toBe(
      'OUTBOX_OUTSIDE_TENANT_TRANSACTION',
    );
    expect(inserted).toEqual([]);
    expect(noSetting.inserted).toEqual([]);
  });

  it('refuses when the request context and the database disagree about the tenant', async () => {
    const { tx, inserted } = fakeTransaction('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');

    expect(await codeOf(inTenant(() => outbox.emit(tx, workflowClosedV1, input)))).toBe(
      'OUTBOX_OUTSIDE_TENANT_TRANSACTION',
    );
    expect(inserted).toEqual([]);
  });

  it('rejects a payload that breaks the contract, including an unknown field, and inserts nothing', async () => {
    const { tx, inserted } = fakeTransaction(TENANT);
    const bad = [
      { ...input.payload, outcome: 'maybe' },
      { ...input.payload, extra: 'field' },
      { ...input.payload, tenant_id: TENANT },
    ];

    for (const payload of bad) {
      expect(
        await codeOf(
          inTenant(() =>
            outbox.emit(tx, workflowClosedV1, { ...input, payload: payload as never }),
          ),
        ),
      ).toBe('EVENT_CONTRACT_INVALID');
    }
    expect(inserted).toEqual([]);
  });

  it('refuses a contract that is not in the registry, even with a registered type name', async () => {
    const { tx, inserted } = fakeTransaction(TENANT);
    const shadow = defineEventContract({
      type: 'workflow.closed.v1',
      aggregateType: 'workflow_instance',
      payload: z.strictObject({}),
    });

    expect(await codeOf(inTenant(() => outbox.emit(tx, shadow, { ...input, payload: {} })))).toBe(
      'EVENT_TYPE_UNREGISTERED',
    );
    expect(inserted).toEqual([]);
  });

  it('carries causation, project and trace context through', async () => {
    const { tx, inserted } = fakeTransaction(TENANT);

    await inTenant(() =>
      outbox.emit(tx, workflowClosedV1, {
        ...input,
        causationId: 'evt-7',
        projectId: '55555555-5555-4555-8555-555555555555',
        traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01',
      }),
    );

    expect(inserted[0]).toMatchObject({
      causationId: 'evt-7',
      projectId: '55555555-5555-4555-8555-555555555555',
      traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01',
    });
  });
});
