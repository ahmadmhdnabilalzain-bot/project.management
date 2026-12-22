import { describe, expect, it } from 'vitest';
import { pageText } from '../src/index.js';

describe('pageText', () => {
  it('keeps_only_what_a_page_draws', () => {
    const html =
      '<html><head><title>T</title></head><body><style>p{}</style><p>A<!-- -->B</p>' +
      '<p>&lt;C&amp;amp;&gt;</p><script>run()</script></body></html>';
    expect(pageText(html).replace(/\s+/g, ' ').trim()).toBe('AB <C&amp;>');
  });
});
