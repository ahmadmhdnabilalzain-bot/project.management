import { describe, expect, it } from 'vitest';

interface Tree {
  readonly [key: string]: string | Tree;
}

function flatten(tree: Tree, prefix = ''): Map<string, string> {
  const entries = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') entries.set(path, value);
    else for (const [nested, text] of flatten(value, path)) entries.set(nested, text);
  }
  return entries;
}

const placeholders = (text: string): string[] =>
  [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1] ?? '').sort();

// Every locale file on disk, including the namespaces that load lazily with their feature.
const files = import.meta.glob<Tree>('../locales/*/*.json', { eager: true, import: 'default' });
const resources = { en: {} as Record<string, Tree>, ar: {} as Record<string, Tree> };
for (const [path, tree] of Object.entries(files)) {
  const [, language, file] = /locales\/(en|ar)\/(.+)\.json$/.exec(path) ?? [];
  if (language === 'en' || language === 'ar') resources[language][file ?? ''] = tree;
}

const namespaces = Object.keys(resources.en);

describe('locale files', () => {
  it('have_the_same_namespaces_in_en_and_ar', () => {
    expect(Object.keys(resources.ar).sort()).toEqual(Object.keys(resources.en).sort());
  });

  describe.each(namespaces)('namespace %s', (namespace) => {
    const en = flatten(resources.en[namespace] ?? {});
    const ar = flatten(resources.ar[namespace] ?? {});

    it('has_identical_key_sets_in_en_and_ar', () => {
      expect([...ar.keys()].sort()).toEqual([...en.keys()].sort());
    });

    it('has_no_empty_translations', () => {
      for (const [lang, entries] of [
        ['en', en],
        ['ar', ar],
      ] as const) {
        for (const [key, text] of entries)
          expect(text.trim(), `${lang}:${namespace}.${key}`).not.toBe('');
      }
    });

    it('uses_the_same_interpolation_placeholders_in_both_languages', () => {
      for (const [key, text] of en) {
        expect(placeholders(ar.get(key) ?? ''), `${namespace}.${key}`).toEqual(placeholders(text));
      }
    });
  });

  it('parity_check_detects_a_missing_arabic_key', () => {
    const en = flatten({ a: 'x', b: 'y' });
    const ar = flatten({ a: 'س' });
    expect([...ar.keys()].sort()).not.toEqual([...en.keys()].sort());
  });
});
