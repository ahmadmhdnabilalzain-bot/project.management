import type { EventEnvelope } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  ENVELOPE_MAX_AGE_MS,
  signEnvelope,
  verifyEnvelope,
  type EnvelopeFields,
} from './envelope.js';
import { EventError } from './errors.js';
import { InMemoryEventKeys } from './testing/in-memory-key-port.js';

const NOW = new Date('2026-12-07T12:00:00.000Z');
const clock = { now: () => NOW };

const fields = (overrides: Partial<EnvelopeFields> = {}): EnvelopeFields => ({
  eventId: '11111111-1111-4111-8111-111111111111',
  eventType: 'workflow.closed.v1',
  consumer: 'document-control.submittal-outcome',
  tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  projectId: null,
  aggregateType: 'workflow_instance',
  aggregateId: '22222222-2222-4222-8222-222222222222',
  aggregateVersion: 1,
  occurredAt: '2026-12-07T11:59:00.000Z',
  correlationId: 'req-1',
  causationId: null,
  traceparent: null,
  tracestate: null,
  actor: { type: 'system', id: null },
  rulePackVersion: null,
  payload: { outcome: 'approved' },
  ...overrides,
});

function keys(): InMemoryEventKeys {
  const store = new InMemoryEventKeys();
  store.rotateTo('k1');
  return store;
}

const codeOf = async (attempt: Promise<unknown>): Promise<string> => {
  try {
    await attempt;
  } catch (error) {
    return error instanceof EventError ? error.code : `not an EventError: ${String(error)}`;
  }
  return 'no error';
};

const verifyAs = (consumer: string, store: InMemoryEventKeys) => (raw: unknown) =>
  verifyEnvelope(raw, { consumer, keys: store.verifyOnly(), clock });

describe('envelope signing and verification', () => {
  it('round-trips a signed envelope for its consumer', async () => {
    const store = keys();
    const envelope = await signEnvelope(fields(), store);

    const verified = await verifyAs('document-control.submittal-outcome', store)(envelope);

    expect(verified).toEqual(envelope);
    expect(envelope.kid).toBe('k1');
  });

  it('rejects an envelope whose payload was edited after signing', async () => {
    const store = keys();
    const envelope = await signEnvelope(fields(), store);
    const forged = { ...envelope, payload: { outcome: 'rejected' } };

    expect(await codeOf(verifyAs(envelope.consumer, store)(forged))).toBe(
      'INVALID_ENVELOPE_SIGNATURE',
    );
  });

  it('rejects an envelope whose tenant was edited after signing (the tenant is never taken unverified)', async () => {
    const store = keys();
    const envelope = await signEnvelope(fields(), store);
    const forged = { ...envelope, tenantId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' };

    expect(await codeOf(verifyAs(envelope.consumer, store)(forged))).toBe(
      'INVALID_ENVELOPE_SIGNATURE',
    );
  });

  it('rejects an envelope signed by another key', async () => {
    const signer = keys();
    const other = keys();
    const envelope = await signEnvelope(fields(), signer);

    expect(await codeOf(verifyAs(envelope.consumer, other)(envelope))).toBe(
      'INVALID_ENVELOPE_SIGNATURE',
    );
  });

  it('rejects an envelope that does not parse, without throwing a raw schema error', async () => {
    expect(await codeOf(verifyAs('c', keys())({ eventId: 'nope' }))).toBe(
      'INVALID_ENVELOPE_SIGNATURE',
    );
    expect(await codeOf(verifyAs('c', keys())(null))).toBe('INVALID_ENVELOPE_SIGNATURE');
  });

  it('rejects a valid envelope copied into another consumer queue', async () => {
    const store = keys();
    const envelope = await signEnvelope(fields(), store);

    expect(await codeOf(verifyAs('finance.draft-tax-invoice', store)(envelope))).toBe(
      'ENVELOPE_CONSUMER_MISMATCH',
    );
  });

  it('retargeting the consumer field invalidates the signature instead of passing as the other consumer', async () => {
    const store = keys();
    const envelope = await signEnvelope(fields(), store);
    const retargeted: EventEnvelope = { ...envelope, consumer: 'finance.draft-tax-invoice' };

    expect(await codeOf(verifyAs('finance.draft-tax-invoice', store)(retargeted))).toBe(
      'INVALID_ENVELOPE_SIGNATURE',
    );
  });

  it('refuses an envelope older than 33 days and accepts one just inside the limit', async () => {
    const store = keys();
    const tooOld = await signEnvelope(
      fields({ occurredAt: new Date(NOW.getTime() - ENVELOPE_MAX_AGE_MS - 1).toISOString() }),
      store,
    );
    const justInside = await signEnvelope(
      fields({ occurredAt: new Date(NOW.getTime() - ENVELOPE_MAX_AGE_MS).toISOString() }),
      store,
    );

    expect(await codeOf(verifyAs(tooOld.consumer, store)(tooOld))).toBe('ENVELOPE_TOO_OLD');
    await expect(verifyAs(justInside.consumer, store)(justInside)).resolves.toBeDefined();
  });

  it('verifies envelopes signed with a previous key until that key retires', async () => {
    const store = keys();
    const old = await signEnvelope(fields(), store);
    store.rotateTo('k2');
    const fresh = await signEnvelope(fields(), store);

    await expect(verifyAs(old.consumer, store)(old)).resolves.toBeDefined();
    await expect(verifyAs(fresh.consumer, store)(fresh)).resolves.toBeDefined();
    expect(fresh.kid).toBe('k2');

    store.retire('k1');

    expect(await codeOf(verifyAs(old.consumer, store)(old))).toBe('INVALID_ENVELOPE_SIGNATURE');
    await expect(verifyAs(fresh.consumer, store)(fresh)).resolves.toBeDefined();
  });

  it('cannot sign without a signing key (a verify-only holder has no way to sign)', async () => {
    const empty = new InMemoryEventKeys();

    await expect(signEnvelope(fields(), empty)).rejects.toThrow('no signing key');
    expect('sign' in keys().verifyOnly()).toBe(false);
  });

  it('signs the same bytes regardless of payload key order', async () => {
    const store = keys();
    const first = await signEnvelope(fields({ payload: { a: 1, b: 2 } }), store);
    const second = await signEnvelope(fields({ payload: { b: 2, a: 1 } }), store);

    expect(second.sig).toBe(first.sig);
  });
});
