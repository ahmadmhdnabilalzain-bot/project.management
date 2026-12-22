import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { pdfjsSizeLimits, withSizeLimits } from './pdfjs-size-limits';

const path = createRequire(import.meta.url).resolve('pdfjs-dist/build/pdf.worker.mjs');
const library = readFileSync(path, 'utf8');

/** Runs the plugin's own transform on a module, as the bundler does. */
const transformed = (code: string, id: string): unknown => {
  const { transform } = pdfjsSizeLimits();
  if (typeof transform !== 'function') throw new Error('The plugin has no transform.');
  return Reflect.apply(transform, undefined, [code, id]);
};

describe('the picture size limits', () => {
  it('applies_to_the_installed_library', () => {
    expect(withSizeLimits(library)).toContain('["SMask", "Mask"]');
  });

  it('checks_the_size_a_jpeg_2000_picture_states', () => {
    expect(withSizeLimits(library)).toContain('image.width * image.height > 40000000');
  });

  it('takes_the_installed_worker_by_the_path_it_is_installed_at', () => {
    expect(transformed(library, path)).toHaveProperty('code', withSizeLimits(library));
    expect(transformed(library, path.replace('pdf.worker.mjs', 'pdf.mjs'))).toBeUndefined();
  });

  it('refuses_a_library_it_does_not_recognise', () => {
    expect(() => withSizeLimits('nothing to change')).toThrow(/found it 0 times/);
  });
});
