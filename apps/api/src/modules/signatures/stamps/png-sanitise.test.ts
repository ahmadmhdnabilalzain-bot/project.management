import { crc32, deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { sanitisePng } from './png-sanitise.js';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const chunk = (type: string, data: Buffer = Buffer.alloc(0)): Buffer => {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const framed = Buffer.alloc(body.length + 8);
  framed.writeUInt32BE(data.length, 0);
  body.copy(framed, 4);
  framed.writeUInt32BE(crc32(body), body.length + 4);
  return framed;
};

function header(width = 4, height = 4, depth = 8, colour = 0, interlace = 0): Buffer {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  data.set([depth, colour, 0, 0, interlace], 8);
  return chunk('IHDR', data);
}

/** Rows of `bytesPerRow` zero bytes, each after its filter byte. */
const pixels = (bytesPerRow = 4, rows = 4): Buffer =>
  chunk('IDAT', deflateSync(Buffer.alloc((bytesPerRow + 1) * rows), { level: 9 }));

const file = (...chunks: Buffer[]): Buffer => Buffer.concat([SIGNATURE, ...chunks]);
const end = chunk('IEND');

describe('sanitisePng', () => {
  it('keeps a plain image byte for byte', () => {
    const plain = file(header(), pixels(), end);

    expect(sanitisePng(plain)).toEqual(plain);
  });

  it.each([
    ['colour with alpha', file(header(4, 4, 8, 6), pixels(16), end)],
    ['sixteen bits', file(header(4, 4, 16, 2), pixels(24), end)],
    ['one bit', file(header(10, 4, 1, 0), pixels(2), end)],
    ['a palette', file(header(4, 4, 8, 3), chunk('PLTE', Buffer.alloc(3)), pixels(), end)],
  ])('takes an image with %s', (_what, image) => {
    expect(sanitisePng(image)).toEqual(image);
  });

  it.each([
    ['a colour depth the format does not have', file(header(4, 4, 1, 2), pixels(2), end)],
    ['a palette depth the format does not have', file(header(4, 4, 16, 3), pixels(8), end)],
    ['a palette image without its palette', file(header(4, 4, 8, 3), pixels(), end)],
  ])('refuses %s', (_what, image) => {
    expect(() => sanitisePng(image)).toThrow(/stamp image is refused/);
  });

  it('reads chunk names exactly, so a look-alike is not taken for the pixels', () => {
    const decoy = chunk('IDAT', deflateSync(Buffer.alloc(20)));
    decoy.writeUInt8(0xc9, 4); // "I" with the high bit set
    const bomb = file(header(), decoy, pixels(4000, 4000), end);

    expect(() => sanitisePng(bomb)).toThrow(/stamp image is refused/);
  });

  it('writes the pixels again as one chunk, with nothing that followed the data', () => {
    const data = deflateSync(Buffer.alloc(20), { level: 1 });
    const split = file(
      header(),
      chunk('IDAT', data.subarray(0, 5)),
      chunk('IDAT', Buffer.concat([data.subarray(5), Buffer.from('tail')])),
      end,
    );

    expect(sanitisePng(split)).toEqual(file(header(), pixels(), end));
  });

  it('drops what is not drawn: text, profiles and bytes after the end', () => {
    const carried = file(
      header(),
      chunk('zTXt', deflateSync(Buffer.alloc(10_000_000))),
      chunk('iCCP', Buffer.from('x')),
      pixels(),
      end,
      Buffer.from('tail'),
    );

    expect(sanitisePng(carried)).toEqual(file(header(), pixels(), end));
  });

  it.each([
    ['is not a PNG', Buffer.from('<svg/>')],
    ['has no header first', file(pixels(), header(), end)],
    ['has a second header', file(header(), header(30_000, 30_000), pixels(), end)],
    ['is too wide', file(header(2001, 1), pixels(2001, 1), end)],
    ['is interlaced', file(header(4, 4, 8, 0, 1), pixels(), end)],
    ['has an unknown colour type', file(header(4, 4, 8, 5), pixels(), end)],
    ['is animated', file(header(), chunk('acTL', Buffer.alloc(8)), pixels(), end)],
    ['inflates beyond its size', file(header(), pixels(4000, 4000), end)],
    ['holds too few pixels', file(header(), pixels(4, 3), end)],
    ['has no pixels', file(header(), end)],
    ['has no end', file(header(), pixels())],
    ['is cut inside a chunk', file(header(), pixels()).subarray(0, 40)],
    ['has broken pixel data', file(header(), chunk('IDAT', Buffer.from('nonsense')), end)],
    ['needs a chunk we do not know', file(header(), chunk('ABCD'), pixels(), end)],
  ])('refuses a file that %s', (_what, image) => {
    expect(() => sanitisePng(image)).toThrow(/stamp image is refused/);
  });
});
