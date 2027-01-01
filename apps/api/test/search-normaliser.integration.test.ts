/**
 * The Arabic and English text rules of search (ADR-0016 decision 2): one normaliser for stored
 * text and for queries. Every row of the ADR's table has a pair here.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';

let postgres: MigratedPostgres;

beforeAll(async () => {
  postgres = await startMigratedPostgres();
});

afterAll(async () => {
  await postgres.stop();
});

async function matches(text: string, query: string): Promise<boolean> {
  const { rows } = await postgres.adminPool.query<{ hit: boolean }>(
    `select to_tsvector('public.pm_search', public.search_text_v1($1))
       @@ websearch_to_tsquery('public.pm_search', public.search_text_v1($2)) as hit`,
    [text, query],
  );
  return rows[0]?.hit === true;
}

describe('search normaliser', () => {
  it.each([
    ['marks (tashkeel)', 'مُحَمَّد', 'محمد'],
    ['tatweel', 'مـــخطط', 'مخطط'],
    ['alef forms', 'إبراهيم', 'ابراهيم'],
    ['alef maqsura and ya', 'مبنى', 'مبني'],
    ['ta marbuta', 'مدرسة', 'مدرسه'],
    ['Persian kaf and ya', 'کهربائی', 'كهربائي'],
    ['Arabic-Indic digits', 'الطابق ١٢٣', '123'],
    ['Persian digits', 'الطابق ۴۵', '45'],
    ['a phrase with and without the article', 'مخطط الطابق الأول', '"الطابق الاول"'],
    // The stemmer alone cuts a bare word and the same word with its article differently.
    ['a bare word under the article', 'الواجهة', 'واجهة'],
    ['a bare word under "for the"', 'تكسية للواجهة', 'واجهه'],
    ['the article on the query only', 'واجهة', 'للواجهة'],
    ['a bare word under "and the"', 'والواجهة', 'واجهة'],
    ['a bare word under "with the"', 'بالواجهة', 'الواجهة'],
    ['an excluded word with its article', 'مخطط الواجهة', 'مخطط -سقف'],
    ['English stemming', 'Reinforced concrete columns', 'column'],
    ['English case', 'WATERPROOFING Membrane', 'waterproofing'],
    ['a code by its parts', 'STR-ARC-0042-Rev3', 'str-arc-0042'],
    ['a code with other separators', 'MEP_101.2 / B', 'mep 101'],
    ['both languages in one text', 'Slab بلاطة level 3', 'بلاطه slab'],
  ])('finds %s', async (_name, text, query) => {
    await expect(matches(text, query)).resolves.toBe(true);
  });

  it.each([
    ['another word', 'concrete column', 'beam'],
    ['another number', 'ARC-0042', '0043'],
    ['an excluded word written without its article', 'مخطط الواجهة', 'مخطط -واجهة'],
    ['an excluded word', 'concrete column', 'concrete -column'],
  ])('does not find %s', async (_name, text, query) => {
    await expect(matches(text, query)).resolves.toBe(false);
  });

  it.each([
    ['A-101', 'a101', true],
    ['A101', 'A 101', true],
    ['STR-ARC-0042-Rev3', '0042rev', true],
    ['ARC-٠٠٤٢', '0042', true],
    ['A-101', '102', false],
    // Without a digit it is a word, and the word rules decide.
    ['ARC-0042', 'rc', false],
    ['ARC-0042', '4', false],
  ])('reads %s as a reference for %s: %s', async (ref, query, expected) => {
    const { rows } = await postgres.adminPool.query<{ hit: boolean }>(
      'select public.search_code_match_v1($1, $2) as hit',
      [ref, query],
    );
    expect(rows[0]?.hit).toBe(expected);
  });
});

describe('the stored words', () => {
  // A generated column has no value yet when a BEFORE trigger runs: a guard that compares the whole
  // row would find it changed on every update, and refuse moves that change nothing.
  it('are left out by every guard that compares a whole row', async () => {
    const { rows } = await postgres.adminPool.query<{ guard: string }>(
      `select distinct p.proname as guard
         from pg_trigger t
         join pg_class c on c.oid = t.tgrelid
         join pg_proc p on p.oid = t.tgfoid
         join information_schema.columns k on k.table_name = c.relname
        where k.column_name = 'search_words' and not t.tgisinternal
          and (t.tgtype & 2) > 0 and (t.tgtype & 16) > 0
          and p.prosrc ~* 'to_jsonb\\s*\\(\\s*new\\s*\\)\\s*-(?!>)'
          and p.prosrc !~* 'search_words'`,
    );
    expect(rows).toEqual([]);
  });
});
