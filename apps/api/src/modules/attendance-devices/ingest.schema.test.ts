import { describe, expect, it } from 'vitest';
import {
  HARD_MAX_EVENTS_PER_BATCH,
  INGEST_BODY_LIMIT_BYTES,
  assessSkew,
  ingestBatchSchema,
  ingestEventSchema,
} from './ingest.schema.js';

const event = {
  deviceSeq: 7,
  workerRef: 'W-0042',
  deviceTime: '2026-12-07T05:00:00Z',
  direction: 'in',
  verificationMethod: 'device_verified',
} as const;

describe('ingest event schema', () => {
  it('accepts the optional listState of a managed device', () => {
    expect(ingestEventSchema.safeParse({ ...event, listState: 'fresh' }).success).toBe(true);
    expect(ingestEventSchema.safeParse({ ...event, listState: 'stale' }).success).toBe(true);
  });

  it('accepts the documented shape, with or without milliseconds', () => {
    expect(ingestEventSchema.safeParse(event).success).toBe(true);
    expect(
      ingestEventSchema.safeParse({ ...event, deviceTime: '2026-12-07T05:00:00.123Z' }).success,
    ).toBe(true);
  });

  it.each([
    ['a biometric template', { biometricTemplate: 'AAAA' }],
    ['an image', { image: 'data:image/png;base64,AAAA' }],
    ['a raw sample', { rawSample: [1, 2, 3] }],
    ['a worker name', { workerName: 'A. Worker' }],
    ['an emirates id', { emiratesId: '784-1990-1234567-1' }],
    ['a confidence score', { confidence: 0.98 }],
    ['an __proto__ key', JSON.parse('{"__proto__": {"x": 1}}') as object],
  ])('rejects %s (unknown properties are refused)', (_label, extra) => {
    expect(ingestEventSchema.safeParse({ ...event, ...extra }).success).toBe(false);
  });

  it.each([
    ['deviceSeq zero', { deviceSeq: 0 }],
    ['a negative deviceSeq', { deviceSeq: -1 }],
    ['a fractional deviceSeq', { deviceSeq: 1.5 }],
    ['a deviceSeq as a string', { deviceSeq: '7' }],
    ['a deviceSeq above 2^53', { deviceSeq: Number.MAX_SAFE_INTEGER + 1 }],
    ['an empty worker ref', { workerRef: '' }],
    ['a worker ref with a space', { workerRef: 'A B' }],
    ['a worker ref with a newline', { workerRef: 'W-1\nX' }],
    ['a 65 character worker ref', { workerRef: 'W'.repeat(65) }],
    ['a device time without Z', { deviceTime: '2026-12-07T05:00:00' }],
    ['a device time with an offset', { deviceTime: '2026-12-07T09:00:00+04:00' }],
    ['an impossible date', { deviceTime: '2026-13-45T05:00:00Z' }],
    ['an unknown direction', { direction: 'sideways' }],
    ['an unknown method', { verificationMethod: 'fingerprint' }],
    ['an unknown list state', { listState: 'old' }],
  ])('rejects %s', (_label, change) => {
    expect(ingestEventSchema.safeParse({ ...event, ...change }).success).toBe(false);
  });
});

const batch = {
  batchId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  sentAtDeviceTime: '2026-12-07T05:00:00Z',
  events: [event],
};

describe('ingest batch schema', () => {
  it('accepts one to 500 events and refuses an empty batch', () => {
    expect(ingestBatchSchema.safeParse(batch).success).toBe(true);
    expect(ingestBatchSchema.safeParse({ ...batch, events: [] }).success).toBe(false);
    const many = Array.from({ length: 501 }, (_unused, i) => ({ ...event, deviceSeq: i + 1 }));
    expect(ingestBatchSchema.safeParse({ ...batch, events: many }).success).toBe(false);
  });

  it('requires a batch id and a device send time, both strict', () => {
    expect(ingestBatchSchema.safeParse({ ...batch, batchId: 'nope' }).success).toBe(false);
    expect(ingestBatchSchema.safeParse({ ...batch, sentAtDeviceTime: undefined }).success).toBe(
      false,
    );
    expect(
      ingestBatchSchema.safeParse({ ...batch, sentAtDeviceTime: '2026-12-07T05:00:00+04:00' })
        .success,
    ).toBe(false);
  });

  it('refuses a repeated deviceSeq inside one batch and extra top-level properties', () => {
    expect(ingestBatchSchema.safeParse({ ...batch, events: [event, event] }).success).toBe(false);
    expect(ingestBatchSchema.safeParse({ ...batch, extra: true }).success).toBe(false);
  });
});

describe('assessSkew', () => {
  const received = new Date('2026-12-07T05:00:00Z');

  it.each([
    ['2026-12-07T05:00:00Z', 0, false],
    ['2026-12-07T05:05:00Z', 300, false],
    ['2026-12-07T05:05:01Z', 301, true],
    ['2026-12-07T04:54:59Z', -301, true],
    ['2026-12-06T05:00:00Z', -86_400, true],
  ])('device time %s is %i seconds off, flagged %s', (deviceTime, skew, flagged) => {
    expect(assessSkew(new Date(deviceTime), received, 300)).toEqual({
      skewSeconds: skew,
      flagged,
    });
  });
});

describe('assessSkew storage bounds', () => {
  const received = new Date('2026-12-07T05:00:00Z');

  it.each([
    ['1950-01-01T00:00:00Z', -2_147_483_648],
    ['2099-01-01T00:00:00Z', 2_147_483_647],
    ['9999-12-31T23:59:59Z', 2_147_483_647],
  ])('clamps the skew of %s to the int4 range and flags it', (deviceTime, skewSeconds) => {
    expect(assessSkew(new Date(deviceTime), received, 300)).toEqual({ skewSeconds, flagged: true });
  });
});

describe('ingest body limit', () => {
  it('leaves room for twice the largest legal batch', () => {
    const largest = {
      batchId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      sentAtDeviceTime: '2026-12-07T05:00:00.000Z',
      events: Array.from({ length: HARD_MAX_EVENTS_PER_BATCH }, (_unused, index) => ({
        deviceSeq: Number.MAX_SAFE_INTEGER - index,
        workerRef: 'W'.repeat(64),
        deviceTime: '2026-12-07T05:00:00.000Z',
        direction: 'out',
        verificationMethod: 'device_verified',
        listState: 'fresh',
      })),
    };

    expect(ingestBatchSchema.safeParse(largest).success).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(largest)) * 2).toBeLessThanOrEqual(
      INGEST_BODY_LIMIT_BYTES,
    );
  });
});
