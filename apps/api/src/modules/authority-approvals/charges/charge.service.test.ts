/**
 * The service asks for `noc:view_fee` itself. The route guard asks for it too, so over HTTP the
 * service's own check never decides; a second caller of the service would rely on it.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Caller } from '../register/authority.access.js';
import { AuthorityChargeService, type ChargeDependencies } from './charge.service.js';

const held = vi.hoisted(() => new Set<string>());
vi.mock('../register/authority.access.js', () => ({
  may: (_: unknown, permission: string) => held.has(permission),
}));

const caller = { projectId: 'project', principal: {} } as Caller;

/** A visit with no fees, over a store that would fail a write. */
const service = () => {
  const insert = vi.fn();
  const deps = {
    charges: { list: () => Promise.resolve([]), insert },
    visits: { find: () => Promise.resolve({}) },
  } as unknown as ChargeDependencies;
  return { insert, charges: new AuthorityChargeService(deps) };
};
const holding = (...permissions: string[]) => {
  held.clear();
  for (const permission of permissions) held.add(permission);
};
const write = { input: { amountMinor: 1, currency: 'AED' as const, reimbursable: false } };
const of = { inspectionId: 'visit', kind: 'inspection_fee' as const };

describe('a fee and a caller without noc:view_fee', () => {
  it('is not typed, though the caller edits the register', async () => {
    holding('noc:edit');
    const { charges, insert } = service();
    await expect(charges.record({} as never, caller, of, write)).rejects.toMatchObject({
      status: 403,
    });
    expect(insert).not.toHaveBeenCalled();
  });

  it('is not offered for typing either', async () => {
    holding('noc:edit');
    await expect(service().charges.list({} as never, caller, 'visit')).resolves.toMatchObject({
      mayRecord: false,
    });
    holding('noc:edit', 'noc:view_fee');
    await expect(service().charges.list({} as never, caller, 'visit')).resolves.toMatchObject({
      mayRecord: true,
    });
  });
});
