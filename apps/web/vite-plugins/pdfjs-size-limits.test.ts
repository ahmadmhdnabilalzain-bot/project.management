import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { withSizeLimits } from './pdfjs-size-limits';

const library = readFileSync(
  createRequire(import.meta.url).resolve('pdfjs-dist/build/pdf.worker.mjs'),
  'utf8',
);

describe('the picture size limits', () => {
  it('applies_to_the_installed_library', () => {
    expect(withSizeLimits(library)).toContain('["SMask", "Mask"]');
  });

  it('checks_the_size_a_jpeg_2000_picture_states', () => {
    expect(withSizeLimits(library)).toContain('image.width * image.height > 40000000');
  });

  it('refuses_a_library_it_does_not_recognise', () => {
    expect(() => withSizeLimits('nothing to change')).toThrow(/found it 0 times/);
  });
});
