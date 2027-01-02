/** What the run says when it cannot warn: silence would hide a warning that is owed. */
import { describe, expect, it, vi } from 'vitest';
import { expiryRun, type ExpiringSecurity } from './securities.expiry.job.js';

vi.mock('../contracts/index.js', () => ({
  contractParties: () => Promise.resolve([{ participantId: 'a', role: 'contractor' }]),
}));
vi.mock('./security-type.js', () => ({
  BOND: { find: () => Promise.resolve(undefined) },
  POLICY: {},
}));

const security: ExpiringSecurity = {
  security_type: 'bond',
  id: 'b1',
  tenant_id: 't',
  project_id: 'p',
  contract_id: 'c',
  expires_on: '2027-01-12',
  sent: [],
};

/** A transaction whose every read of the parties finds one. */
const tx = {
  select: () => ({
    from: () => ({
      where: () => ({
        orderBy: () => ({
          limit: () => Promise.resolve([{ participantId: 'a', organisationId: 'o' }]),
        }),
      }),
    }),
  }),
};

describe('a record the acting party cannot see', () => {
  it('is logged, and nothing is sent', async () => {
    const warn = vi.fn();
    const emit = vi.fn();
    const run = expiryRun({
      database: { withScope: (_scope, work) => work(tx as never) },
      listExpiring: () => Promise.resolve([security]),
      outbox: { emit },
      clock: { now: () => new Date('2027-01-02T08:00:00Z') },
      logger: { warn, error: vi.fn() },
    });

    const counts = await run({ signal: new AbortController().signal, state: {} as never });

    expect([counts['examined'], counts['sent']]).toEqual([1, 0]);
    expect(warn).toHaveBeenCalledWith(
      { securityId: 'b1', contractId: 'c' },
      'The party acting for the contract cannot see a record that is due a warning',
    );
    expect(emit).not.toHaveBeenCalled();
  });
});
