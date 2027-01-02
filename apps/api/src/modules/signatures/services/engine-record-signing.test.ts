import { describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../../test/support/create-stub.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { signingStepsOf } from '../../platform/workflow/signing-steps.js';
import { engineRecordSigning, type EngineRecordSource } from './engine-record-signing.js';

vi.mock('../../platform/workflow/signing-steps.js');

const DAYS = 3;
const DIGEST_LENGTH = 64;
const SEEN = 'a'.repeat(DIGEST_LENGTH);
const OTHER = 'b'.repeat(DIGEST_LENGTH);

const port = engineRecordSigning({
  recordType: 'variation',
  recordClass: 'WSH',
  snapshotSchemaVersion: 1,
  load: () =>
    Promise.resolve({
      ref: 'VO-0001',
      projectId: 'p',
      rowVersion: 1,
      title: { en: 'Works', ar: null },
      fields: { days: DAYS },
      fullyVisible: true,
    }),
  read: () => Promise.resolve(undefined),
} satisfies EngineRecordSource);

async function sealed(decision: object): Promise<string> {
  vi.mocked(signingStepsOf).mockResolvedValue(
    new Map([['s', { instanceId: 'i', cycle: 1, minimumAcr: null }]]) as unknown as Awaited<
      ReturnType<typeof signingStepsOf>
    >,
  );
  const record = await port.load(createStub<TenantTransaction>({}), {
    recordId: 'r',
    stepId: 's',
    forUpdate: false,
    outcome: 'approved',
    commentSha256: null,
    resubmissionDueOn: undefined,
    ...decision,
  });
  return Buffer.from(record?.snapshot ?? []).toString('utf8');
}

describe('what a signature on an engine record stands for', () => {
  it('holds the record, the outcome and the comment', async () => {
    const approved = await sealed({ commentSha256: SEEN });

    expect(JSON.parse(approved)).toEqual({
      days: DAYS,
      outcome: 'approved',
      commentSha256: SEEN,
    });
    await expect(sealed({ commentSha256: OTHER })).resolves.not.toBe(approved);
    await expect(sealed({ outcome: 'rejected', commentSha256: SEEN })).resolves.not.toBe(approved);
  });
});
