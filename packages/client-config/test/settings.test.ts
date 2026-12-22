import { describe, expect, it } from 'vitest';
import { loadClientSettings } from '../src/index.js';
import { folder, problemsOf } from './fixtures.js';

const client = { slug: 'acme-tower', displayName: { en: 'Acme', ar: 'أكمي' } };

describe('loadClientSettings', () => {
  it('reads an empty folder as the product itself', () => {
    expect(loadClientSettings(folder({ 'README.md': '# x' }))).toEqual({
      client: null,
      product: {},
      disabledModules: [],
    });
  });

  it('reads the client name, the product name and the switched-off modules', () => {
    const dir = folder({
      'settings.json': { schemaVersion: 1, client, product: { family: 'Acme Sites' } },
      'modules.json': { schemaVersion: 1, disabled: ['quality', 'document-control'] },
    });
    expect(loadClientSettings(dir)).toEqual({
      client,
      product: { family: 'Acme Sites' },
      disabledModules: ['quality', 'document-control'],
    });
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['an unknown file', { 'setings.json': {} }, 'setings.json: is not a file'],
    ['broken JSON', { 'settings.json': '{' }, 'settings.json: is not valid JSON'],
    ['a misspelt key', { 'settings.json': { schemaVersion: 1, clinet: client } }, 'clinet'],
    ['no schema version', { 'settings.json': {} }, 'settings.json (schemaVersion)'],
    [
      'a slug with spaces',
      { 'settings.json': { schemaVersion: 1, client: { ...client, slug: 'Acme Tower' } } },
      'settings.json (client.slug): must be lower-case',
    ],
    [
      'markup in a name',
      { 'settings.json': { schemaVersion: 1, product: { family: '<b>Acme</b>' } } },
      'must be one line of plain text',
    ],
    [
      'a module named twice',
      { 'modules.json': { schemaVersion: 1, disabled: ['quality', 'quality'] } },
      'modules.json (disabled): names a module twice',
    ],
  ])('refuses %s', (_case, files, expected) => {
    expect(problemsOf(() => loadClientSettings(folder(files))).join('\n')).toContain(expected);
  });

  it('refuses a folder that does not exist', () => {
    expect(problemsOf(() => loadClientSettings(`${folder()}/nowhere`))).toEqual([
      '.: the client folder does not exist',
    ]);
  });
});
