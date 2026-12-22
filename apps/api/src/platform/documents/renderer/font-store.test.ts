import { BUNDLED_FONTS } from '@pm/doc-templates';
import { describe, expect, it } from 'vitest';
import { loadFonts } from './font-store.js';

describe('font store', () => {
  it('loads_every_pinned_font_with_its_coverage', async () => {
    const { files, coverage } = await loadFonts();
    expect(files.map((file) => file.name)).toEqual(BUNDLED_FONTS.map((font) => font.name));
    expect(coverage).toHaveLength(BUNDLED_FONTS.length);
  });

  it('refuses_a_file_that_does_not_match_its_hash', async () => {
    const [font] = BUNDLED_FONTS;
    const tampered = [{ name: font?.name ?? '', sha256: '0'.repeat(64) }];
    await expect(loadFonts(undefined, tampered)).rejects.toThrow('pinned SHA-256');
  });
});
