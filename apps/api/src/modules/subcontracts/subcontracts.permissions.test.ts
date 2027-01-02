/**
 * The permission each act asks for. Only the commercial manager holds the writing ones, so no seat
 * can tell them apart through the application; this does.
 */
import type { Permission } from '@pm/policy';
import { describe, expect, it, vi } from 'vitest';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { BackChargeService } from './back-charge.service.js';
import type { SubcontractCaller } from './subcontracts.decisions.js';
import { SubcontractService } from './subcontracts.service.js';

const ownSubcontract = vi.hoisted(() => vi.fn(() => Promise.resolve({})));
vi.mock('./subcontracts.access.js', () => ({
  ownSubcontract,
  ownSubcontracts: () => Promise.resolve([]),
}));

const row = { id: 'x', contractId: 'c' };
const tx = {
  select: () => ({ from: () => ({ where: () => Promise.resolve([row]) }) }),
} as unknown as TenantTransaction;
const caller = {} as SubcontractCaller;
const stop = new Error('stop');

/** Every permission asked for until the first that writes. */
async function asked(act: (deps: never) => Promise<unknown>): Promise<Permission[]> {
  const seen: Permission[] = [];
  const decisions = {
    may: () => true,
    require: (_: unknown, __: unknown, permission: Permission) => {
      seen.push(permission);
      return permission.endsWith(':view') ? Promise.resolve() : Promise.reject(stop);
    },
  };
  await expect(act({ decisions } as never)).rejects.toBe(stop);
  return seen;
}

const charges = (deps: never) => new BackChargeService(deps);
const body = {} as never;

describe('the permission of each act', () => {
  it.each([
    [
      'terms',
      (d: never) => new SubcontractService(d).addTerms(tx, caller, 'c', body),
      'subcontract:edit',
    ],
    ['raise', (d: never) => charges(d).raise(tx, caller, 'c', body), 'back_charge:create'],
    ['change', (d: never) => charges(d).change(tx, caller, 'x', body, 1), 'back_charge:edit'],
    ['notify', (d: never) => charges(d).notify(tx, caller, 'x', body, 1), 'back_charge:edit'],
    ['answer', (d: never) => charges(d).answer(tx, caller, 'x', body, 1), 'back_charge:approve'],
    ['withdraw', (d: never) => charges(d).withdraw(tx, caller, 'x', body, 1), 'back_charge:close'],
  ])('%s', async (_, act, expected) => {
    const seen = await asked(act);
    expect(seen.at(-1)).toBe(expected);
  });
});

describe('a write the database refuses', () => {
  const amount = 987_654_321;
  const failing = {
    insert: () => ({
      values: () => Promise.reject(new Error(`Failed query: insert, params: ${String(amount)}`)),
    }),
    select: () => ({
      from: () => ({ where: () => ({ orderBy: () => ({ limit: () => Promise.resolve([]) }) }) }),
    }),
  } as unknown as TenantTransaction;
  const deps = {
    decisions: { may: () => true, require: () => Promise.resolve() },
    numbering: { allocateNumber: () => Promise.resolve({ value: 1, formatted: 'BC-1' }) },
    clock: { now: () => new Date(0) },
  } as never;
  const person = { principal: {} } as SubcontractCaller;

  it.each([
    ['terms', () => new SubcontractService(deps).addTerms(failing, person, 'c', body)],
    ['a back-charge', () => charges(deps).raise(failing, person, 'c', body)],
  ])('of %s carries no amount into the error', async (_, act) => {
    const error = await act().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).not.toContain(String(amount));
    expect((error as Error).cause).toBeUndefined();
  });
});

describe('reading', () => {
  it('of a charge is refused when its subcontract is not the caller’s own', async () => {
    ownSubcontract.mockRejectedValueOnce(stop);
    const deps = { decisions: { require: () => Promise.resolve() } } as never;
    await expect(charges(deps).get(tx, caller, 'x')).rejects.toBe(stop);
  });

  it('of a subcontract leaves the charges out for who may not see them', async () => {
    const read = vi.fn(() => ({ where: () => ({ orderBy: () => Promise.resolve([]) }) }));
    const deps = {
      decisions: {
        require: () => Promise.resolve(),
        may: (_: unknown, permission: Permission) => permission !== 'back_charge:view',
      },
    } as never;
    const inner = { select: () => ({ from: read }) } as unknown as TenantTransaction;
    const detail = await new SubcontractService(deps).get(inner, caller, 'c');
    // The terms are the only rows read.
    expect(read).toHaveBeenCalledTimes(1);
    expect(detail.backCharges).toEqual([]);
  });
});
