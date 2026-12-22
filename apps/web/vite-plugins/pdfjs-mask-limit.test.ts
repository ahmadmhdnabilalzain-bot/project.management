import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { withMaskLimit } from './pdfjs-mask-limit';

const library = readFileSync(
  createRequire(import.meta.url).resolve('pdfjs-dist/build/pdf.worker.mjs'),
  'utf8',
);

describe('the mask size limit', () => {
  it('applies_to_the_installed_library', () => {
    expect(withMaskLimit(library)).toContain('["SMask", "Mask"]');
  });

  it('refuses_a_library_it_does_not_recognise', () => {
    expect(() => withMaskLimit('nothing to change')).toThrow(/found it 0 times/);
  });
});
