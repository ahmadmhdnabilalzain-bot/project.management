/** Loads the bundled fonts once and refuses a file that does not match its pinned hash. */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  BUNDLED_FONTS,
  type BundleAsset,
  FONT_DIRECTORY,
  type FontFile,
  readCoverage,
} from '@pm/doc-templates';

export interface LoadedFonts {
  readonly files: readonly BundleAsset[];
  readonly coverage: readonly ReturnType<typeof readCoverage>[];
}

export async function loadFonts(
  directory: URL = FONT_DIRECTORY,
  fonts: readonly FontFile[] = BUNDLED_FONTS,
): Promise<LoadedFonts> {
  const files = await Promise.all(
    fonts.map(async ({ name, sha256 }) => {
      const bytes = await readFile(new URL(name, directory));
      if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
        throw new Error(`Font ${name} does not match its pinned SHA-256`);
      }
      return { name, bytes };
    }),
  );
  return { files, coverage: files.map((file) => readCoverage(file.bytes)) };
}
