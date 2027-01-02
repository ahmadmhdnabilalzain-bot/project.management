/**
 * What a revocation does not get past, whatever the row policies let through: a signature of
 * another project, and one made on a step the caller does not read. Both answer as if there were none.
 */
import { describe, expect, it, vi } from 'vitest';
import * as stored from '../signature-verify.repository.js';
import { SignatureRevocations } from './signature-revocations.js';

vi.mock('@pm/policy', async (original) => ({
  ...(await original()),
  decide: () => ({ effect: 'allow' }),
}));
vi.mock('../signature-verify.repository.js', () => ({ loadStoredSignature: vi.fn() }));
vi.mock('../signature-revocation.repository.js', () => ({
  lockRevocationOf: vi.fn(),
  tablesOfSignature: vi.fn().mockResolvedValue({}),
  findRevocation: vi.fn(),
  requestersOf: vi.fn().mockResolvedValue([]),
}));

const STEP = '6f1c2a10-1111-4c2c-8c2c-c2c2c2c2c2c2';

function revoke({ projectId = 'here', reads = [STEP] } = {}) {
  vi.mocked(stored.loadStoredSignature).mockResolvedValue({
    event: {
      projectId,
      recordType: 'submittal',
      recordId: 'r',
      signerUserId: 'signer',
      signerOrganisationId: 'signing company',
      statement: Buffer.from(JSON.stringify({ context: { stepId: STEP, outcome: 'approved' } })),
    },
  } as never);
  const reading = {
    read: () => Promise.resolve({ resource: {}, steps: new Map(reads.map((id) => [id, 'aal2'])) }),
  };
  const revocations = new SignatureRevocations({
    database: { withScope: (_scope: unknown, work: (tx: never) => unknown) => work({} as never) },
    records: { find: () => ({ reading, revocationApprovals: 1 }) },
    stepUp: { require: () => Promise.resolve({}) },
  } as never);
  const caller = {
    principal: { userId: 'caller', orgId: 'another company' },
    projectId: 'here',
    scope: {},
  };
  return revocations.revoke(caller as never, 'signature', 'signed_in_error', {} as never);
}

describe('what a revocation answers before it asks whose signature it is', () => {
  it('goes on to that question for a signature the caller reads', async () => {
    await expect(revoke()).rejects.toMatchObject({ status: 403 });
  });

  it('knows no signature of another project', async () => {
    await expect(revoke({ projectId: 'elsewhere' })).rejects.toMatchObject({ status: 404 });
  });

  it('knows no signature made on a step the caller does not read', async () => {
    await expect(revoke({ reads: [] })).rejects.toMatchObject({ status: 404 });
  });
});
