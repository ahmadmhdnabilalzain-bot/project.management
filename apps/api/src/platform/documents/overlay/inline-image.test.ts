import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { closersFor } from './content-check.js';

const content = (...parts: (string | Buffer)[]) =>
  Buffer.concat(parts.map((part) => (typeof part === 'string' ? Buffer.from(part) : part)));
const image = (dictionary: string, data: string | Buffer) =>
  content(`q BI ${dictionary} ID `, data, '\nEI Q');

const GREY = '/W 4 /H 1 /BPC 8 /CS /G';
const MASK = '/IM true /W 8 /H 2';

describe('an image written into a content stream', () => {
  it.each([
    ['stored as it is', image(GREY, 'abcd')],
    ['a bitmap glyph of a font', image(MASK, Buffer.from([0x00, 0xff]))],
    ['with its length', image(`${GREY} /L 4`, 'abcd')],
    ['packed', image(`${GREY} /F /Fl`, deflateSync(Buffer.from('abcd')))],
    ['written in hexadecimal', image(`${GREY} /F /AHx`, '61626364>')],
    ['with an array among its entries', image(`${GREY} /D [0 1]`, 'abcd')],
  ])('%s is passed over', (_name, bytes) => {
    expect(closersFor(bytes)).toBe('');
  });

  it('is followed by instructions that are still checked', () => {
    expect(() => closersFor(content(image(GREY, 'abcd'), ' Q'))).toThrow(
      expect.objectContaining({ code: 'SOURCE_UNSAFE_CONTENT' }),
    );
  });

  it.each([
    ['ends sooner than its size says', image(GREY, 'a\nEI Q Q')],
    ['is longer than its size says', image(GREY, 'abcdef')],
    ['gives a length that is not its size', image(`${GREY} /L 9`, 'abcd EI Q')],
    ['has two widths', image(`${GREY} /Width 900`, 'abcd')],
    ['says a key twice', image(`/W 900 ${GREY}`, 'abcd')],
    ['does not say how many bytes a dot takes', image('/W 1 /H 1 /BPC 8 /CS /Named', 'a')],
    ['holds more than the picture, with the two letters in it', image(`${GREY} /F /AHx`, 'EIQ>')],
    [
      'is packed, longer than the picture and holds the two letters',
      image(`${GREY} /F /Fl`, deflateSync(Buffer.from('abcdEIQ Q Q'), { level: 0 })),
    ],
    ['has no end', content(`BI ${GREY} ID abcd`)],
  ])('is refused when it %s', (_name, bytes) => {
    expect(() => closersFor(bytes)).toThrow(
      expect.objectContaining({ code: 'SOURCE_UNSAFE_CONTENT' }),
    );
  });
});
