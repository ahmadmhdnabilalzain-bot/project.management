import { EVENT_CONTRACTS, workflowClosedV1 } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { defineConsumer, type ConsumerSpec } from './define-consumer.js';
import { assertScopeAllowsSubscriptions, EVENT_SCOPE_CLASSES } from './event-scope.js';
import { MAX_DELIVERY_ATTEMPTS } from './retry-policy.js';

const spec = (overrides: Partial<ConsumerSpec> = {}): ConsumerSpec => ({
  name: 'document-control.submittal-outcome',
  subscribes: ['workflow.closed.v1'],
  ordering: 'none',
  runAs: { systemCapability: 'submittal.apply_workflow_outcome' },
  handler: () => Promise.resolve(),
  ...overrides,
});

const scopes = { 'workflow.closed.v1': 'WSH', 'ipc.certified.v1': 'CON' } as const;

describe('the event scope registry', () => {
  it('lists a class for every registered event contract, so a new event is classified', () => {
    const unclassified = EVENT_CONTRACTS.filter(
      (contract) => EVENT_SCOPE_CLASSES[contract.type] === undefined,
    ).map((contract) => contract.type);
    expect(unclassified).toEqual([]);
  });

  it('lists no event type that has no contract', () => {
    const types = new Set(EVENT_CONTRACTS.map((contract) => contract.type));
    expect(Object.keys(EVENT_SCOPE_CLASSES).filter((type) => !types.has(type))).toEqual([]);
  });
});

describe('the CON scope check', () => {
  it('lets a project consumer subscribe to a project-visible event', () => {
    expect(() => {
      assertScopeAllowsSubscriptions('a.b', 'project', ['workflow.closed.v1'], scopes);
    }).not.toThrow();
  });

  it('refuses a project consumer on a CON event, naming the rule', () => {
    expect(() => {
      assertScopeAllowsSubscriptions('a.b', 'project', ['ipc.certified.v1'], scopes);
    }).toThrow(/contract_party/);
  });

  it('lets a contract_party consumer subscribe to a CON event', () => {
    expect(() => {
      assertScopeAllowsSubscriptions('a.b', 'contract_party', ['ipc.certified.v1'], scopes);
    }).not.toThrow();
  });

  it('refuses an event type with no declared class, even for a contract_party consumer', () => {
    expect(() => {
      assertScopeAllowsSubscriptions('a.b', 'contract_party', ['unknown.thing.v1'], scopes);
    }).toThrow(/no declared scope class/);
  });
});

describe('defineConsumer scope and attempts', () => {
  const conContracts = [...EVENT_CONTRACTS, { ...workflowClosedV1, type: 'ipc.certified.v1' }];

  it('defaults the scope to project, the narrow choice', () => {
    expect(defineConsumer(spec()).scope).toBe('project');
  });

  it('fails at definition when a project consumer subscribes to a CON event', () => {
    expect(() =>
      defineConsumer(spec({ subscribes: ['ipc.certified.v1'] }), {
        contracts: conContracts,
        eventScopes: scopes,
      }),
    ).toThrow(/ADR-0005 R9/);
  });

  it('accepts a contract_party consumer on a CON event', () => {
    const consumer = defineConsumer(
      spec({ subscribes: ['ipc.certified.v1'], scope: 'contract_party' }),
      {
        contracts: conContracts,
        eventScopes: scopes,
      },
    );
    expect(consumer.scope).toBe('contract_party');
  });

  it('refuses more attempts than the delivery ceiling', () => {
    expect(() => defineConsumer(spec({ maxAttempts: MAX_DELIVERY_ATTEMPTS + 1 }))).toThrow(
      /ceiling/,
    );
    expect(defineConsumer(spec({ maxAttempts: MAX_DELIVERY_ATTEMPTS })).maxAttempts).toBe(
      MAX_DELIVERY_ATTEMPTS,
    );
  });
});
