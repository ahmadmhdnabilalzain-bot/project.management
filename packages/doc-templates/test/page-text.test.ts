import { describe, expect, it } from 'vitest';
import { pageText, tableHeaderTexts } from '../src/index.js';
import { cpuMicrosPerRun } from './cpu-cost.js';

describe('pageText', () => {
  it('keeps_only_what_a_page_draws', () => {
    const html =
      '<html><head><title>T</title></head><body><style>p{}</style><p>A<!-- -->B</p>' +
      '<p>&lt;C&amp;amp;&gt;</p><script>run()</script></body></html>';
    expect(pageText(html).replace(/\s+/g, ' ').trim()).toBe('AB <C&amp;>');
  });

  // Four times the input costs about four times as much in one pass, and sixteen times as much
  // for a pattern that rescans the rest of the input at every opening tag.
  it.each(['<head>', '<style>', '<script>', '<', '<!-- '])(
    'grows_linearly_with_many_unclosed_%s',
    (opening) => {
      const cost = (repeats: number): number => {
        const html = opening.repeat(repeats);
        return cpuMicrosPerRun(() => pageText(html));
      };
      expect(cost(40_000) / cost(10_000)).toBeLessThan(9);
    },
    120_000,
  );
});

describe('tableHeaderTexts', () => {
  it('gives_the_text_of_each_table_header', () => {
    const html = '<table><thead><tr><th>A</th><th>B</th></tr></thead></table><thead><th>C';
    expect(tableHeaderTexts(html).map((text) => text.replace(/\s+/g, ' ').trim())).toEqual([
      'A B',
      '',
    ]);
  });
});
