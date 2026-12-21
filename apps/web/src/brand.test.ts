import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BRAND_ASSETS,
  documentTitle,
  PRODUCT_DESCRIPTOR,
  PRODUCT_FAMILY,
  PRODUCT_NAME,
} from './brand';
import arCommon from './locales/ar/common.json';
import enCommon from './locales/en/common.json';
import { readThemes } from './theme/read-tokens';

const SRC = import.meta.dirname;
const WEB = join(SRC, '..');
const isTest = (file: string): boolean => file.endsWith('.test.ts') || file.endsWith('.test.tsx');

function filesUnder(dir: string, extensions: readonly string[]): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return filesUnder(path, extensions);
    return extensions.some((ext) => name.endsWith(ext)) ? [path] : [];
  });
}

describe('product name', () => {
  it('is "MubinFlow - Project Management", with the Latin wordmark kept in Arabic', () => {
    expect(PRODUCT_FAMILY).toBe('MubinFlow');
    expect(PRODUCT_NAME.en).toBe('MubinFlow - Project Management');
    expect(PRODUCT_NAME.ar).toBe('MubinFlow - إدارة المشاريع');
    expect(PRODUCT_DESCRIPTOR.ar).toBe('إدارة المشاريع');
  });

  it('is written once: brand.ts is the only source file that contains it', () => {
    const files = filesUnder(SRC, ['.ts', '.tsx', '.json'])
      .map((path) => relative(SRC, path))
      .filter((file) => file !== 'brand.ts' && !isTest(file));
    // Code and text, not comments (a comment may cite the source of the look). Case-insensitive,
    // with or without a space: also catches "Mubinflow" and "Mubin Flow".
    const isComment = (line: string): boolean =>
      ['//', '/*', '*'].some((start) => line.trim().startsWith(start));
    const spelled = (file: string): string =>
      readFileSync(join(SRC, file), 'utf8')
        .split('\n')
        .filter((line) => !isComment(line))
        .join('\n')
        .toLowerCase()
        .replaceAll(' ', '');
    const hits = files.filter((file) => spelled(file).includes('mubinflow'));
    expect(hits).toEqual([]);
  });

  it('is the default page title in index.html', () => {
    const html = readFileSync(join(WEB, 'index.html'), 'utf8');
    expect(html).toContain(`<title>${PRODUCT_NAME.en}</title>`);
  });

  it('keeps the old placeholder name out of both languages (no appName key is left)', () => {
    expect('appName' in enCommon).toBe(false);
    expect('appName' in arCommon).toBe(false);
  });
});

describe('documentTitle', () => {
  it('is the full product name when there is no page', () => {
    expect(documentTitle('en')).toBe('MubinFlow - Project Management');
    expect(documentTitle('ar')).toBe('MubinFlow - إدارة المشاريع');
    expect(documentTitle('en', '   ')).toBe(PRODUCT_NAME.en);
  });

  it('puts the page first with a short suffix, so tabs tell apart', () => {
    expect(documentTitle('en', ' Pay  groups. ')).toBe('Pay groups · MubinFlow');
    expect(documentTitle('ar', 'حالة النظام')).toBe('حالة النظام · MubinFlow');
  });
});

describe('brand assets', () => {
  it('every file brand.ts names exists in public/brand', () => {
    const missing = Object.values(BRAND_ASSETS).filter((url) => {
      try {
        return !statSync(join(WEB, 'public', url)).isFile();
      } catch {
        return true;
      }
    });
    expect(missing).toEqual([]);
  });

  it('index.html wires the favicons and the touch icon to those files', () => {
    const html = readFileSync(join(WEB, 'index.html'), 'utf8');
    [
      BRAND_ASSETS.faviconSvg,
      BRAND_ASSETS.favicon32,
      BRAND_ASSETS.favicon16,
      BRAND_ASSETS.appleTouchIcon,
    ].forEach((url) => {
      expect(html).toContain(`href="${url}"`);
    });
  });

  it('the browser chrome colour in index.html is the light canvas token, with both themes on the tag', () => {
    const html = readFileSync(join(WEB, 'index.html'), 'utf8');
    const themes = readThemes();
    const light = themes.light['canvas'] ?? '';
    const dark = themes.dark['canvas'] ?? '';
    expect(light).not.toBe('');
    expect(dark).not.toBe('');
    expect(html).toContain(
      `<meta name="theme-color" content="${light}" data-light="${light}" data-dark="${dark}" />`,
    );
  });
});
