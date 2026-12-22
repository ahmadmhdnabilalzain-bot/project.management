import { describe, expect, it } from 'vitest';

import { makeFixture } from './test-support.js';
import { verifySignature } from './verify.js';

/** Private values a verifier may not or can no longer read do not lower the verdict. */
describe('private values that are withheld', () => {
  it.each([
    ['erased', 'PRIVATE_DETAILS_ERASED'],
    ['private', 'PRIVATE_DETAILS_NOT_SHOWN'],
  ] as const)('stays valid when the column key is %s, and says so', async (reason, code) => {
    const { input } = await makeFixture();

    const result = verifySignature({ ...input, columns: { status: 'withheld', reason } });

    expect(result.verdict).toBe('valid');
    expect(result.findings).toMatchObject([{ code, severity: 'informational' }]);
    expect(result.skippedSteps).toEqual([]);
  });

  it('says it once when the snapshot is withheld too', async () => {
    const { input } = await makeFixture();
    const withheld = { status: 'withheld', reason: 'private' } as const;

    const result = verifySignature({ ...input, columns: withheld, subjectSnapshot: withheld });

    expect(result.verdict).toBe('valid');
    expect(result.findings.map((finding) => finding.code)).toEqual(['PRIVATE_DETAILS_NOT_SHOWN']);
  });

  it('still reports an altered statement', async () => {
    const { input } = await makeFixture();

    const result = verifySignature({
      ...input,
      statementSha256: 'a'.repeat(64),
      columns: { status: 'withheld', reason: 'erased' },
    });

    expect(result.verdict).toBe('invalid');
  });
});
