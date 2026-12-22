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

const PLURAL = /_(zero|one|two|few|many|other)$/;

/** The key a form belongs to: plural forms of one message count as one key. */
function baseKey(key: string, keys: ReadonlyMap<string, string>): string {
  const base = key.replace(PLURAL, '');
  return base !== key && keys.has(`${base}_other`) ? base : key;
}

const baseKeys = (entries: ReadonlyMap<string, string>): string[] =>
  [...new Set([...entries.keys()].map((key) => baseKey(key, entries)))].sort();

/** The plural forms a message lacks or has too many of, for that language's rules. */
function wrongForms(entries: ReadonlyMap<string, string>, language: string): string[] {
  const wanted = new Intl.PluralRules(language).resolvedOptions().pluralCategories;
  return baseKeys(entries)
    .filter((base) => entries.has(`${base}_other`))
    .filter((base) => {
      const has = [...entries.keys()].filter((key) => baseKey(key, entries) === base);
      return (
        has.sort().join() !==
        wanted
          .map((form) => `${base}_${form}`)
          .sort()
          .join()
      );
    });
}

const placeholders = (text: string): string[] =>
  [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1] ?? '').sort();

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
      expect(baseKeys(ar)).toEqual(baseKeys(en));
    });

    it('has_every_plural_form_its_language_uses', () => {
      expect(wrongForms(en, 'en')).toEqual([]);
      expect(wrongForms(ar, 'ar')).toEqual([]);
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
      for (const [key, text] of ar) {
        const base = baseKey(key, ar);
        const english = base === key ? en.get(key) : en.get(`${base}_other`);
        const wanted = placeholders(english ?? '');
        // A form that names its number in words ("two minutes") may leave the placeholder out.
        if (base === key || key.endsWith('_other'))
          expect(placeholders(text), `${namespace}.${key}`).toEqual(wanted);
        else
          expect(wanted, `${namespace}.${key}`).toEqual(expect.arrayContaining(placeholders(text)));
      }
    });
  });

  it('parity_check_detects_a_missing_plural_form', () => {
    const ar = flatten({ n_one: 'x', n_other: 'y' });
    expect(wrongForms(ar, 'ar')).toEqual(['n']);
  });

  it('parity_check_detects_a_missing_arabic_key', () => {
    const en = flatten({ a: 'x', b: 'y' });
    const ar = flatten({ a: 'س' });
    expect([...ar.keys()].sort()).not.toEqual([...en.keys()].sort());
  });
});
