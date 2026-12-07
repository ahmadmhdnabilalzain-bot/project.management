import { describe, expect, it } from 'vitest';
import { assessSkew, ingestBatchSchema, ingestEventSchema } from './ingest.schema.js';

const event = {
  seq: 7,
  workerRef: 'W-0042',
  deviceTime: '2026-12-07T05:00:00Z',
  direction: 'in',
  verificationMethod: 'device_verified',
} as const;

describe('ingest event schema', () => {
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
    ['seq zero', { seq: 0 }],
    ['a negative seq', { seq: -1 }],
    ['a fractional seq', { seq: 1.5 }],
    ['a seq as a string', { seq: '7' }],
    ['a seq above 2^53', { seq: Number.MAX_SAFE_INTEGER + 1 }],
    ['an empty worker ref', { workerRef: '' }],
    ['a worker ref with a space', { workerRef: 'A B' }],
    ['a worker ref with a newline', { workerRef: 'W-1\nX' }],
    ['a 65 character worker ref', { workerRef: 'W'.repeat(65) }],
    ['a device time without Z', { deviceTime: '2026-12-07T05:00:00' }],
    ['a device time with an offset', { deviceTime: '2026-12-07T09:00:00+04:00' }],
    ['an impossible date', { deviceTime: '2026-13-45T05:00:00Z' }],
    ['an unknown direction', { direction: 'sideways' }],
    ['an unknown method', { verificationMethod: 'fingerprint' }],
  ])('rejects %s', (_label, change) => {
    expect(ingestEventSchema.safeParse({ ...event, ...change }).success).toBe(false);
  });
});

describe('ingest batch schema', () => {
  it('accepts one to 500 events and refuses an empty batch', () => {
    expect(ingestBatchSchema.safeParse({ events: [event] }).success).toBe(true);
    expect(ingestBatchSchema.safeParse({ events: [] }).success).toBe(false);
    const many = Array.from({ length: 501 }, (_unused, i) => ({ ...event, seq: i + 1 }));
    expect(ingestBatchSchema.safeParse({ events: many }).success).toBe(false);
  });

  it('refuses a repeated seq inside one batch and extra top-level properties', () => {
    expect(ingestBatchSchema.safeParse({ events: [event, event] }).success).toBe(false);
    expect(ingestBatchSchema.safeParse({ events: [event], extra: true }).success).toBe(false);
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
