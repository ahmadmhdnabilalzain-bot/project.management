import { afterEach, describe, expect, it, vi } from 'vitest';
import { compileForm, validateAnswers } from '../src/index.js';
import { loadFixture } from './support.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('no dynamic Function (design §2.5.7)', () => {
  it('compiles_and_validates_without_building_code_from_a_tenant_definition', () => {
    const calls: unknown[][] = [];
    const real = Function;
    vi.stubGlobal(
      'Function',
      new Proxy(real, {
        construct: (target, args: string[]) => {
          calls.push(args);
          return Reflect.construct(target, args);
        },
        apply: (target, self, args: string[]) => {
          calls.push(args);
          return Reflect.apply(target, self, args) as unknown;
        },
      }),
    );
    const compiled = compileForm(loadFixture('valid-all-types.json'));
    // One answer for every object-shaped leaf: Zod would compile a parser for each.
    const id = '00000000-0000-4000-8000-000000000001';
    const result = validateAnswers(
      compiled,
      {
        hazards_ok: { value: 'yes' },
        inspector_signature: { signatureEventId: id },
        area: { lbsNodeId: id },
      },
      { mode: 'draft', notFuture: null },
    );
    expect(Object.keys(result.values)).toEqual(
      expect.arrayContaining(['hazards_ok', 'inspector_signature', 'area']),
    );
    expect(calls).toEqual([]);
  });
});
