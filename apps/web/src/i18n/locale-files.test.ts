import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { discoverNamespaces, groupByLanguage, parseLocalePath } from './locale-files';
import { arabic } from './arabic';
import { NAMESPACES, resources } from './resources';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return name === 'locales' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('locale file discovery', () => {
  it('reads_language_and_namespace_from_the_path', () => {
    expect(parseLocalePath('../locales/ar/status.json')).toEqual({
      language: 'ar',
      namespace: 'status',
    });
    expect(parseLocalePath('../locales/fr/status.json')).toBeUndefined();
    expect(parseLocalePath('../locales/en/nested/x.json')).toBeUndefined();
  });

  it('finds_the_namespaces_of_each_language_sorted', () => {
    expect(
      discoverNamespaces(['/l/locales/en/b.json', '/l/locales/en/a.json', '/l/locales/ar/a.json']),
    ).toEqual({ en: ['a', 'b'], ar: ['a'] });
  });

  it('groups_file_contents_by_language_and_namespace', () => {
    expect(groupByLanguage({ '/l/locales/en/a.json': { x: 'y' } })).toEqual({
      en: { a: { x: 'y' } },
      ar: {},
    });
  });

  it('bundles_only_the_shell_namespaces_eagerly_and_arabic_apart', () => {
    expect(NAMESPACES).toEqual(['auth', 'common', 'errors', 'shell', 'ui']);
    expect(Object.keys(resources)).toEqual(['en']);
    expect(Object.keys(arabic).sort()).toEqual([...NAMESPACES]);
  });

  it('lets_only_the_shell_own_common_json', () => {
    const importers = sourceFiles(SRC)
      .filter((file) => /locales\/(en|ar)\/common\.json/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(SRC, file));
    expect(importers.filter((file) => !file.startsWith('i18n/'))).toEqual([]);
  });
});
