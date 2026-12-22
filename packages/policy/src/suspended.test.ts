import { describe, expect, it } from 'vitest';
import { assignment, principal, resource, run } from './fixtures.js';
import { ReasonCode } from './model.js';

describe('a suspended party is read only', () => {
  const suspended = principal([assignment('site_engineer')], 'contractor', { suspended: true });
  const active = principal([assignment('site_engineer')], 'contractor');
  const inScope = { discipline: 'mep', locationPath: '/site/b1' };
  const scoped = (p: typeof active) => ({
    ...p,
    assignments: p.assignments.map((a) => ({
      ...a,
      disciplines: ['mep'],
      locationPrefixes: ['/site'],
    })),
  });
  const record = resource(inScope);

  it.each(['rfi:view', 'document:download'] as const)('may still %s', (permission) => {
    expect(run(scoped(suspended), permission, record).effect).toBe('allow');
  });

  it.each(['rfi:create', 'rfi:edit', 'rfi:submit'] as const)(
    'may not %s, although an active member may',
    (permission) => {
      expect(run(scoped(active), permission, record).effect).toBe('allow');
      expect(run(scoped(suspended), permission, record)).toMatchObject({
        effect: 'deny',
        visibility: 'visible',
        reason: ReasonCode.PartySuspended,
      });
    },
  );
});
