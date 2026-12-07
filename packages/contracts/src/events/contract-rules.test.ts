import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineEventContract } from './contract.js';
import { findContractViolations } from './contract-rules.js';
import { EVENT_CONTRACTS, findEventContract } from './index.js';

const S0 = { sensitivity: 'S0' } as const;

/** A contract that follows every rule; each test below adds exactly one defect to it. */
const withFields = (
  fields: z.ZodRawShape,
  type = 'sample.changed.v1',
): ReturnType<typeof defineEventContract> =>
  defineEventContract({
    type,
    aggregateType: 'sample',
    payload: z.strictObject({ record_id: z.uuid().meta(S0), ...fields }),
  });

const rulesOf = (contract: ReturnType<typeof defineEventContract>): string[] =>
  findContractViolations(contract).map((violation) => violation.rule);

describe('registered event contracts', () => {
  it('registers at least one contract (guards against a vacuous pass)', () => {
    expect(EVENT_CONTRACTS.length).toBeGreaterThan(0);
  });

  it.each(EVENT_CONTRACTS.map((contract) => [contract.type, contract] as const))(
    '%s passes every payload rule',
    (_type, contract) => {
      expect(findContractViolations(contract)).toEqual([]);
    },
  );

  it('has unique event types', () => {
    const types = EVENT_CONTRACTS.map((contract) => contract.type);

    expect(new Set(types).size).toBe(types.length);
  });

  it('looks a contract up by type', () => {
    expect(findEventContract('workflow.closed.v1')?.aggregateType).toBe('workflow_instance');
    expect(findEventContract('nope.v1')).toBeUndefined();
  });
});

describe('contract rules (mutation checks: each defect must be caught)', () => {
  it('accepts the clean baseline', () => {
    expect(rulesOf(withFields({}))).toEqual([]);
  });

  it('rejects a payload that tolerates unknown fields', () => {
    const loose = defineEventContract({
      type: 'sample.changed.v1',
      aggregateType: 'sample',
      payload: z.object({ record_id: z.uuid().meta(S0) }),
    });

    expect(rulesOf(loose)).toContain('payload-not-strict');
  });

  it('rejects a field with no sensitivity annotation', () => {
    expect(rulesOf(withFields({ state: z.enum(['a', 'b']) }))).toContain('missing-sensitivity');
  });

  it.each(['S2', 'S3', 'S4'])('rejects a field annotated %s', (level) => {
    const contract = withFields({ state: z.enum(['a']).meta({ sensitivity: level }) });

    expect(rulesOf(contract)).toContain('sensitivity-too-high');
  });

  it('rejects an unbounded string and accepts a bounded one', () => {
    expect(rulesOf(withFields({ note: z.string().meta(S0) }))).toContain('unbounded-string');
    expect(rulesOf(withFields({ note: z.string().max(10).meta(S0) }))).toEqual([]);
  });

  it('finds an unbounded string inside an optional wrapper and a nested object', () => {
    const nested = withFields({
      detail: z.strictObject({ note: z.string().optional().meta(S0) }).meta(S0),
    });

    expect(findContractViolations(nested)).toEqual([
      expect.objectContaining({ rule: 'unbounded-string', path: 'detail.note' }),
    ]);
  });

  it.each([
    'wage',
    'passport',
    'emiratesId',
    'iban',
    'dob',
    'phone',
    'labour_card',
    'email',
    'name',
    'first_name',
    'address',
  ])('rejects the personal-data field name %s', (name) => {
    const contract = withFields({ [name]: z.enum(['x']).meta(S0) });

    expect(rulesOf(contract)).toContain('denied-field-name');
  });

  it.each(['amount', 'net_value', 'unit_price', 'rate', 'total', 'cost_minor'])(
    'rejects the money-looking field name %s',
    (name) => {
      expect(rulesOf(withFields({ [name]: z.number().int().meta(S0) }))).toContain('money-field');
    },
  );

  it.each([
    'tenantId',
    'tenant_id',
    'projectId',
    'eventId',
    'occurredAt',
    'correlationId',
    'actor',
  ])('rejects the envelope field %s', (name) => {
    expect(rulesOf(withFields({ [name]: z.enum(['x']).meta(S0) }))).toContain('envelope-field');
  });

  it.each(['secret_enc', 'tokenEnc'])('rejects the encrypted field %s', (name) => {
    expect(rulesOf(withFields({ [name]: z.enum(['x']).meta(S0) }))).toContain('encrypted-field');
  });

  it('rejects a type that names an S3 fact while the payload points at a person', () => {
    const pointing = withFields({ user_id: z.uuid().meta(S0) }, 'safety.injury_recorded.v1');
    const keyedByIncident = withFields({}, 'safety.injury_recorded.v1');

    expect(rulesOf(pointing)).toContain('event-type-names-s3-fact');
    expect(rulesOf(keyedByIncident)).toEqual([]);
  });

  it('refuses to define a contract whose type has no version suffix', () => {
    expect(() => withFields({}, 'sample.changed')).toThrow(/module.name.v1/);
  });
});
