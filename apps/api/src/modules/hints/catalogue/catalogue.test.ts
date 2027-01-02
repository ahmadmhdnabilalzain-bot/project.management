import { describe, expect, it } from 'vitest';
import type { CodeCorpusPort } from '../corpus/code-corpus.port.js';
import { inventedCorpus } from '../corpus/invented-corpus.js';
import { loadCatalogue, runnableChecks } from './catalogue.js';

const entry = {
  checkId: 'R1-01',
  checkClass: 'a',
  title: 'Title block is complete',
  titleAr: 'جدول العنوان مكتمل',
  category: 'title_block',
  clauseIds: ['ZZ-INVENTED-1.1'],
};

describe('the check catalogue', () => {
  it('holds checks 1 to 10 of class (a), each resting on a clause of the corpus', () => {
    const catalogue = loadCatalogue();

    expect(catalogue.checks.map(({ checkId }) => checkId)).toEqual(
      Array.from({ length: 10 }, (_, i) => `R1-${String(i + 1).padStart(2, '0')}`),
    );
    expect(runnableChecks(catalogue, inventedCorpus())).toHaveLength(10);
  });

  it('has a hash that changes with its content', () => {
    expect(loadCatalogue([entry]).hash).not.toBe(
      loadCatalogue([{ ...entry, title: 'Other' }]).hash,
    );
    expect(loadCatalogue([entry]).hash).toMatch(/^[0-9a-f]{64}$/u);
  });

  it('names every check in both languages', () => {
    for (const { titleAr } of loadCatalogue().checks) expect(titleAr).toMatch(/\p{Script=Arabic}/u);
  });

  it.each([
    ['a check without a clause', [{ ...entry, clauseIds: [] }]],
    ['two checks with one id', [entry, entry]],
    ['an unknown category', [{ ...entry, category: 'verdict' }]],
    ['a field that is not in the shape', [{ ...entry, verdict: 'reject' }]],
    ['no check at all', []],
  ])('refuses %s', (_name, entries) => {
    expect(() => loadCatalogue(entries)).toThrow();
  });

  it('does not run a check whose clause the corpus does not hold', () => {
    const corpus = inventedCorpus();
    const without: CodeCorpusPort = {
      ...corpus,
      find: (id) => (id === 'ZZ-INVENTED-1.1' ? undefined : corpus.find(id)),
    };

    const ids = runnableChecks(loadCatalogue(), without).map(({ checkId }) => checkId);

    expect(ids).not.toContain('R1-01');
    expect(ids).toHaveLength(9);
  });
});

describe('the invented corpus', () => {
  it('says in every clause that it is not a real rule', () => {
    const corpus = inventedCorpus();

    expect(corpus.kind).toBe('invented');
    for (const { clauseIds } of loadCatalogue().checks) {
      for (const id of clauseIds) {
        expect(corpus.find(id)?.excerpt).toMatch(/^Invented example, not a real rule\./u);
      }
    }
    expect(corpus.find('ZZ-INVENTED-9.9')).toBeUndefined();
  });
});
