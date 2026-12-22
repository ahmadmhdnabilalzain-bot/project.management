import { describe, expect, it } from 'vitest';
import { onePage, rawPdf, SQUARE } from '../../../../test/support/overlay-raw.js';
import { load } from './load.js';

describe('reading a file into the library', () => {
  it('refuses one with an object it cannot read, rather than leave it out', async () => {
    const source = rawPdf(onePage(SQUARE, { 5: '<< /Broken ' }));
    await expect(load(source)).rejects.toMatchObject({ code: 'SOURCE_UNREADABLE' });
  });
});
