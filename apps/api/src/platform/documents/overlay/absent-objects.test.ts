/** The reading of the upload itself, apart from the processes around it. */
import { describe, expect, it } from 'vitest';
import { assertNothingAbsent } from './absent-objects.js';

describe('the check for absent objects', () => {
  it('refuses a protected file itself, and does not rely on a later step', async () => {
    const listing = '<< /Encrypt 2 0 R /Root 1 0 R /Size 3 >>\n';

    await expect(assertNothingAbsent(Buffer.from('%PDF-1.7\n'), listing)).rejects.toMatchObject({
      code: 'SOURCE_ENCRYPTED',
    });
  });
});
