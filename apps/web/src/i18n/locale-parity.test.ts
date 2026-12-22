import { describe, expect, it } from 'vitest';
import { discoverNamespaces, groupByLanguage } from './locale-files';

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

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

/**
 * A counted message has one key per plural category of its language, and the languages differ:
 * English has two, Arabic six. Keys are compared without the suffix, and the placeholders on
 * `_other`, since a form such as the Arabic dual says the number in words.
 */
function collapsePlurals(entries: Map<string, string>): Map<string, string> {
  return new Map(
    [...entries]
      .filter(([key]) => !PLURAL_SUFFIX.test(key) || key.endsWith('_other'))
      .map(([key, text]) => [key.replace(PLURAL_SUFFIX, ''), text]),
  );
}

/** The plural forms a language lacks, for each counted message. */
function missingForms(language: string, entries: Map<string, string>): string[] {
  const categories = new Intl.PluralRules(language).resolvedOptions().pluralCategories;
  const bases = new Set(
    [...entries.keys()]
      .filter((key) => PLURAL_SUFFIX.test(key))
      .map((key) => key.replace(PLURAL_SUFFIX, '')),
  );
  return [...bases].flatMap((base) =>
    categories.map((category) => `${base}_${category}`).filter((key) => !entries.has(key)),
  );
}

// Every locale file on disk, including the namespaces that load lazily with their feature.
const files = import.meta.glob<Tree>('../locales/*/*.json', { eager: true, import: 'default' });
const resources = groupByLanguage(files);
const discovered = discoverNamespaces(Object.keys(files));

const namespaces = discovered.en;

describe('locale files', () => {
  it('have_the_same_namespaces_in_en_and_ar', () => {
    expect(discovered.ar).toEqual(discovered.en);
  });

  describe.each(namespaces)('namespace %s', (namespace) => {
    const en = flatten(resources.en[namespace] ?? {});
    const ar = flatten(resources.ar[namespace] ?? {});

    it('has_identical_key_sets_in_en_and_ar', () => {
      expect([...collapsePlurals(ar).keys()].sort()).toEqual(
        [...collapsePlurals(en).keys()].sort(),
      );
    });

    it('has_every_plural_form_of_each_language', () => {
      expect(missingForms('en', en)).toEqual([]);
      expect(missingForms('ar', ar)).toEqual([]);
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
      const arabic = collapsePlurals(ar);
      for (const [key, text] of collapsePlurals(en)) {
        expect(placeholders(arabic.get(key) ?? ''), `${namespace}.${key}`).toEqual(
          placeholders(text),
        );
      }
    });
  });

  it('parity_check_detects_a_missing_arabic_plural_form', () => {
    const arabic = flatten({ n_one: 'x', n_other: 'y' });
    const expected = ['n_few', 'n_many', 'n_two', 'n_zero'];
    expect(missingForms('ar', arabic).sort()).toEqual(expected);
  });

  it('parity_check_detects_a_missing_arabic_key', () => {
    const en = flatten({ a: 'x', b: 'y' });
    const ar = flatten({ a: 'س' });
    expect([...ar.keys()].sort()).not.toEqual([...en.keys()].sort());
  });
});
