import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { checkContent } from './content-check.js';

const content = (...parts: (string | Buffer)[]) =>
  Buffer.concat(parts.map((part) => (typeof part === 'string' ? Buffer.from(part) : part)));
const image = (dictionary: string, data: string | Buffer) =>
  content(`q BI ${dictionary} ID `, data, '\nEI Q');

const GREY = '/W 4 /H 1 /BPC 8 /CS /G';
const MASK = '/IM true /W 8 /H 2';
const hex = (data: string | Buffer) => Buffer.from(data).toString('hex');

const rewritten = (bytes: Buffer) => Buffer.from(checkContent(bytes).content ?? []).toString();
const refusal = expect.objectContaining({ code: 'SOURCE_UNSAFE_CONTENT' }) as Error;

describe('an image written into a content stream', () => {
  it.each([
    ['stored as it is', GREY, 'abcd', `${GREY} /F [/AHx]`],
    ['with its length', `${GREY} /L 4`, 'abcd', `${GREY} /F [/AHx]`],
    ['holding the two letters', MASK, 'EI', `${MASK} /F [/AHx]`],
    ['with an array among its entries', `${GREY} /D [0 1]`, 'abcd', `${GREY} /D [0 1] /F [/AHx]`],
  ])('%s is written again in hexadecimal', (_name, dictionary, data, written) => {
    const bytes = image(dictionary, data);
    expect(rewritten(bytes)).toBe(`q BI ${written} ID ${hex(data)}> EI Q`);
    expect(checkContent(bytes).closers).toBe('');
  });

  it.each(['[/I /RGB 1 <000000ffffff>]', '[/Indexed /DeviceGray 1 (\\000\\377)]'])(
    'may name a palette: %s',
    (palette) => {
      const bytes = image(`/W 4 /H 1 /BPC 8 /CS ${palette}`, 'abcd');
      expect(rewritten(bytes)).toContain(`/CS ${palette} /F [/AHx] ID`);
    },
  );

  it('keeps a last byte of zero when it says its length', () => {
    // Nothing between the data and `EI`: only the length says that the zero is data.
    const bytes = content('BI /W 2 /H 1 /BPC 8 /CS /Cs1 /L 2 ID a\0EI');
    expect(rewritten(bytes)).toContain('ID 6100> EI');
  });

  it('keeps its own encoding under the hexadecimal', () => {
    const packed = deflateSync(Buffer.from('abcd'));
    expect(rewritten(image(`${GREY} /F /Fl /DP <</Predictor 1>>`, packed))).toBe(
      `q BI ${GREY} /F [/AHx /Fl] /DP [null <</Predictor 1>>] ID ${hex(packed)}> EI Q`,
    );
    expect(rewritten(image(`${GREY} /F [/A85 /Fl]`, 'xyz~>'))).toBe(
      `q BI ${GREY} /F [/AHx /A85 /Fl] ID ${hex('xyz~>')}> EI Q`,
    );
  });

  it('is judged at once, however a value is made to be read many ways', () => {
    const bytes = image(`${GREY} /D [${'1'.repeat(28)}x]`, 'abcd');
    const started = performance.now();
    expect(() => checkContent(bytes)).toThrow(refusal);
    expect(performance.now() - started).toBeLessThan(200);
  });

  it('leaves content without one as it is', () => {
    expect(checkContent(content('q 1 g Q')).content).toBeUndefined();
  });

  it('is followed by instructions that are still checked', () => {
    expect(() => checkContent(content(image(GREY, 'abcd'), ' Q'))).toThrow(refusal);
  });

  it.each([
    ['ends sooner than its size says', image(GREY, 'a\nEI Q Q')],
    ['is longer than its size says', image(GREY, 'abcdef')],
    ['gives a length that is not its size', image(`${GREY} /L 9`, 'abcd')],
    ['writes a colour space in code', image('/W 4 /H 1 /BPC 8 /CS /Device#47ray', 'abcd')],
    ['writes its intent in code', image(`${GREY} /Intent /Per#63eptual`, 'abcd')],
    [
      'lists its one filter but not its parameters',
      image(`${GREY} /F [/Fl] /DP <<>> /L 4`, 'abcd'),
    ],
    ['lists its parameters but not its filter', image(`${GREY} /F /Fl /DP [<<>>] /L 4`, 'abcd')],
    ['has more parameters than filters', image(`${GREY} /F [/Fl] /DP [<<>> null] /L 4`, 'abcd')],
    ['has parameters and no filter', image(`${GREY} /DP <<>>`, 'abcd')],
    ['names its colours elsewhere and gives no length', image('/W 2 /H 1 /BPC 8 /CS /Cs1', 'ab')],
    ['has two widths', image(`${GREY} /Width 900`, 'abcd')],
    ['says a key twice', image(`/W 900 ${GREY}`, 'abcd')],
    ['writes a key in code', image(`/Wid#74h 900 ${GREY}`, 'abcd')],
    ['writes a filter in code', image(`${GREY} /F /Fl#61teDecode`, 'abcd')],
    ['has a key that is not known', image(`${GREY} /Unheard 1`, 'abcd')],
    ['has no end', content(`BI ${GREY} ID abcd`)],
    ['hides the start of the data in a list', image(`${GREY} /D [ID]`, 'abcd')],
    ['has a width that is not a number', image('/W true /H 1 /BPC 8 /CS /G', 'abcd')],
    ['has a word where yes or no belongs', image(`${GREY} /I Q`, 'abcd')],
    ['names an encoding that is not known', image(`${GREY} /F /Unheard /L 4`, 'abcd')],
    ['has a word in its palette', image('/W 4 /H 1 /BPC 8 /CS [/I /RGB Q <00>]', 'abcd')],
    ['has a word among its parameters', image(`${GREY} /F /Fl /DP <</Predictor Q>> /L 4`, 'abcd')],
    ['has an intent that is not a name', image(`${GREY} /Intent (Q)`, 'abcd')],
    ['runs two numbers together', image(`${GREY} /D [1-0]`, 'abcd')],
    ['has a number with two points', image(`${GREY} /D [0.1.1]`, 'abcd')],
    ['runs a palette name into its size', image('/W 4 /H 1 /BPC 8 /CS [/I /RGB1 <00>]', 'abcd')],
    [
      'has a value far longer than any real one',
      image(`${GREY} /D [${'0 '.repeat(9000)}]`, 'abcd'),
    ],
  ])('is refused when it %s', (_name, bytes) => {
    expect(() => checkContent(bytes)).toThrow(refusal);
  });
});
