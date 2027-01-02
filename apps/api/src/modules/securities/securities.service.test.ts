import { describe, expect, it, vi } from 'vitest';
import { SecurityService } from './securities.service.js';
import type { SecurityCaller } from './securities.decisions.js';
import { BOND } from './security-type.js';

const CONTRACT = 'c1';
const caller = {
  principal: { userId: 'u', tenantId: 't', orgId: 'o' },
  projectId: 'p',
  participantId: 'me',
} as unknown as SecurityCaller;

/** The place the caller’s company holds on the contract. */
const place = vi.hoisted(() => ({ role: 'contractor' }));

vi.mock('../contracts/index.js', () => ({
  contractParties: () => Promise.resolve([{ participantId: 'me', role: place.role }]),
  completionDates: () => Promise.resolve(new Map()),
  getContract: () => Promise.resolve(null),
  listContracts: () => Promise.resolve([]),
}));

const row = {
  id: 'b1',
  contractId: CONTRACT,
  expiresOn: '2027-06-30',
  status: 'active',
  endReason: null,
  rowVersion: 1,
};

/** A service over a stored bond, where the roles give everything but `withheld`. */
function serviceWith(withheld: readonly string[] = []) {
  const checkAll = vi.fn(() => {
    throw new Error('money in text');
  });
  const insert = vi.fn(() => Promise.resolve());
  const change = vi.fn(() => Promise.resolve());
  const readValue = vi.fn(() => Promise.resolve(undefined));
  const type = {
    ...BOND,
    find: () => Promise.resolve(row),
    insert,
    change,
    readValue,
  } as unknown as typeof BOND;
  const service = new SecurityService(type, {
    decisions: {
      require: () => Promise.resolve(),
      may: (_caller, permission) => !withheld.includes(permission),
    },
    audit: { record: vi.fn() },
    moneyGuard: { checkAll },
    clock: { now: () => new Date('2027-01-01T08:00:00Z') },
  });
  return { service, checkAll, insert, change, readValue };
}

const tx = {} as never;

describe('what a bond refuses before it writes', () => {
  it('checks every name and reason for an amount', async () => {
    const { service, checkAll, insert, change } = serviceWith();
    const body = {
      contractId: CONTRACT,
      kind: 'performance',
      issuerName: 'Bank',
      issuedOn: '2026-01-01',
      expiresOn: '2027-01-01',
    } as const;

    await expect(service.create(tx, caller, body)).rejects.toThrow('money in text');
    await expect(
      service.extend(tx, caller, row.id, { expiresOn: '2028-01-01', reason: 'r' }, 1),
    ).rejects.toThrow('money in text');
    await expect(
      service.end(tx, caller, row.id, { status: 'released', reason: 'r' }, 1),
    ).rejects.toThrow('money in text');

    expect(checkAll).toHaveBeenCalledTimes(3);
    expect(insert).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
  });

  it('reads no amount for a role that may neither see contract values nor keep bonds', async () => {
    const { service, readValue } = serviceWith(['contract:view_value', 'bond:edit']);

    await expect(service.readValue(tx, caller, row.id)).rejects.toMatchObject({ status: 403 });
    expect(readValue).not.toHaveBeenCalled();
  });
});

describe('a party of the contract that is not on its money', () => {
  // The roles alone allow everything here: only the place on the contract refuses.
  it('reads and changes nothing of an amount, and changes nothing of the record', async () => {
    place.role = 'engineer';
    const { service, change, readValue } = serviceWith();
    const refused = { status: 403 };

    await expect(service.readValue(tx, caller, row.id)).rejects.toMatchObject(refused);
    await expect(
      service.writeValue(tx, caller, row.id, {} as never, undefined),
    ).rejects.toMatchObject(refused);
    await expect(
      service.extend(tx, caller, row.id, { expiresOn: '2028-01-01', reason: 'r' }, 1),
    ).rejects.toMatchObject(refused);
    expect(readValue).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
    place.role = 'contractor';
  });
});

describe('an amount that cannot be stored', () => {
  it('is reported by the code alone, never with the parameters of the statement', async () => {
    const { service } = serviceWith();
    const driverError = Object.assign(new Error('Failed query … params: 987654321377'), {
      code: '23514',
    });
    const failing = {
      ...BOND,
      find: () => Promise.resolve(row),
      readValue: () => Promise.resolve(undefined),
      insertValue: () => Promise.reject(driverError),
    } as unknown as typeof BOND;
    const storing = new SecurityService(failing, (service as unknown as { deps: never }).deps);

    const refused = storing.writeValue(tx, caller, row.id, {} as never, undefined);

    await expect(refused).rejects.toThrow(/^The amounts could not be stored \(23514\)\.$/u);
  });
});
