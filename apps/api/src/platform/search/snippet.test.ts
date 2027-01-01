import { describe, expect, it } from 'vitest';
import { snippetOf, wordsOf } from './snippet.js';

const text = (parts: ReturnType<typeof snippetOf>) => parts?.map((part) => part.text).join('');
const marked = (parts: ReturnType<typeof snippetOf>) =>
  parts?.filter((part) => part.match).map((part) => part.text);

describe('snippetOf', () => {
  it('marks the matching words and keeps the text as written', () => {
    const parts = snippetOf('Check the  بلاطة slab today', new Set(['بلاطة', 'slab']));

    expect(text(parts)).toBe('Check the بلاطة slab today');
    expect(marked(parts)).toEqual(['بلاطة', 'slab']);
  });

  it('cuts a long text around the first match and says where it cut', () => {
    const long = Array.from({ length: 100 }, (_, i) => `w${String(i)}`).join(' ');

    const parts = snippetOf(long, new Set(['w50']));

    expect(text(parts)?.startsWith('… w44 ')).toBe(true);
    expect(text(parts)?.endsWith(' w73 …')).toBe(true);
    expect(marked(parts)).toEqual(['w50']);
  });

  it('gives nothing when no word matches', () => {
    expect(snippetOf('concrete', new Set(['steel']))).toBeNull();
  });

  it('leaves markup as plain words', () => {
    const parts = snippetOf('<img src=x onerror=alert(1)> slab', new Set(['slab']));

    expect(text(parts)).toBe('<img src=x onerror=alert(1)> slab');
  });

  it('splits on any white space', () => {
    expect(wordsOf(' a\n\tb  ')).toEqual(['a', 'b']);
  });
});
