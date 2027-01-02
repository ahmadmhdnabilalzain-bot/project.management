import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  CAMERA,
  chunk,
  heic,
  jpeg,
  LATITUDE,
  PIXELS,
  PLACE_TEXT,
  png,
  pointingOften,
  segment,
  tiff,
  webp,
} from './photo.fixture.js';
import { looksLikeRecording } from '../media/iso-sniff.js';
import { photoFormatOf, removePhotoLocation } from './photo-location.js';

const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');

async function cleaned(input: Buffer) {
  const format = photoFormatOf(input);
  if (format === undefined) throw new Error('not seen as a photo');
  const result = await removePhotoLocation(Buffer.from(input), format);
  if (!result.ok) throw new Error('refused');
  return { ...result, format };
}

describe('removePhotoLocation', () => {
  it.each([
    ['jpeg', jpeg()],
    ['jpeg', jpeg({ exif: tiff(false) })],
    ['png', png()],
    ['webp', webp()],
    ['heif', heic()],
  ] as const)('takes the position out of a %s and moves no byte', async (format, input) => {
    expect(text(input)).toContain(LATITUDE);
    expect(text(input)).toContain(PLACE_TEXT);

    const result = await cleaned(input);

    expect(result.format).toBe(format);
    expect(result.changed).toBe(true);
    expect(result.bytes).toHaveLength(input.length);
    expect(text(result.bytes)).not.toContain(LATITUDE);
    expect(text(result.bytes)).not.toContain(PLACE_TEXT);
    // What the photo is shown and dated by stays.
    expect(text(result.bytes)).toContain(CAMERA);
    expect(text(result.bytes)).toContain(PIXELS);
  });

  it.each([
    ['jpeg', jpeg({ trailer: Buffer.from(`ftypmp42 ${LATITUDE}`) })],
    ['png', png(Buffer.from(LATITUDE))],
    ['webp', webp(Buffer.from(LATITUDE))],
  ])('empties what a phone appends after a %s', async (_format, input) => {
    expect(text((await cleaned(input)).bytes)).not.toContain(LATITUDE);
  });

  it('empties a maker box beside the items of a heic', async () => {
    const result = await cleaned(heic({ inner: true }));

    expect(text(result.bytes)).not.toContain(LATITUDE);
  });

  it('reads a directory once however many entries point at it', async () => {
    const repeated = await cleaned(jpeg({ exif: pointingOften(500) }));

    expect(text(repeated.bytes)).not.toContain(LATITUDE);
  });

  const scan = (pairs: number) =>
    Buffer.concat([
      segment(0xda, Buffer.alloc(6)),
      Buffer.alloc(pairs * 2, Buffer.from([0xff, 0x00])),
    ]);

  it.each([
    ['one long scan', [scan(1_500_000)]],
    // None long enough on its own to reach the count for a turn.
    ['many short scans', Array<Buffer>(30).fill(scan(50_000))],
  ])('gives the process back while it walks %s made of markers', async (_name, scans) => {
    const input = Buffer.concat([Buffer.from([0xff, 0xd8]), ...scans, Buffer.from([0xff, 0xd9])]);
    let turns = 0;
    let running = true;
    const count = () => {
      turns += 1;
      if (running) setImmediate(count);
    };
    setImmediate(count);

    await cleaned(input);
    running = false;

    expect(turns).toBeGreaterThanOrEqual(10);
  });

  const camera = (next: number) => jpeg({ exif: tiff(true, { next }) });

  it.each([
    ['points outside the camera data', camera(0x00ffffff)],
    ['points into the header', camera(2)],
  ])('removes the position although the next directory pointer %s', async (_name, input) => {
    const result = await cleaned(input);

    expect(text(result.bytes)).not.toContain(LATITUDE);
    expect(text(result.bytes)).toContain(CAMERA);
  });

  it('accepts a position pointer of zero', async () => {
    const result = await cleaned(jpeg({ exif: tiff(true, { position: 0 }) }));

    expect(text(result.bytes)).toContain(CAMERA);
  });

  it('refuses a heic whose xmp item states no length', async () => {
    const result = await removePhotoLocation(heic({ openText: true }), 'heif');

    expect(result.ok).toBe(false);
  });

  it.each(['heif', 'miaf'])('takes the brand %s for a still picture', (brand) => {
    const head = Buffer.from(`\0\0\0\x10ftyp${brand}\0\0\0\0`, 'latin1');

    expect(photoFormatOf(head)).toBe('heif');
    expect(looksLikeRecording(head, head.length)).toBe(false);
  });

  it('takes as many extents as the bound allows', async () => {
    expect((await cleaned(heic({ extraExtents: 2000 }))).changed).toBe(true);
  });

  it('writes the checksums of the png chunks it emptied again', async () => {
    const bytes = Buffer.from((await cleaned(png())).bytes);

    for (let at = 8; at < bytes.length; at += 12 + bytes.readUInt32BE(at)) {
      const end = at + 8 + bytes.readUInt32BE(at);
      expect(bytes.readUInt32BE(end)).toBe(crc32(bytes.subarray(at + 4, end)));
    }
  });

  it('leaves a photo without a position unchanged', async () => {
    const plain = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

    expect((await cleaned(plain)).changed).toBe(false);
  });

  const start = Buffer.from([0xff, 0xd8]);
  const end = Buffer.from([0xff, 0xd9]);
  const exif = (data: Buffer) =>
    Buffer.concat([start, segment(0xe1, Buffer.from('Exif\0\0'), data), end]);
  const broken = (change: (data: Buffer) => void, padding = 0) => {
    const data = Buffer.concat([tiff(), Buffer.alloc(padding)]);
    change(data);
    return exif(data);
  };

  /** A second directory that states this many entries; its first one points at a position. */
  function halfDirectory(count: number): Buffer {
    const entry = Buffer.alloc(2 + 12);
    entry.writeUInt16LE(count, 0);
    entry.writeUInt16LE(0x8825, 2);
    return exif(Buffer.concat([tiff(true, { next: tiff().length }), entry]));
  }

  it.each([
    ['a jpeg that never ends', jpeg().subarray(0, -2)],
    ['a jpeg segment longer than the file', Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff])],
    ['camera data with no byte order', broken((data) => data.write('XX', 0))],
    ['camera data that is not TIFF', broken((data) => data.writeUInt16LE(43, 2))],
    [
      'more entries than any camera writes',
      // 600 entries of zeros fit the segment, so only the bound refuses them.
      broken((data) => data.writeUInt16LE(600, 8), 8000),
    ],
    [
      'a webp that states more than the file',
      Buffer.concat([Buffer.from('RIFF'), Buffer.from([255, 0, 0, 0]), Buffer.from('WEBP')]),
    ],
    [
      'more blocks of camera data than any file has',
      Buffer.concat([
        start,
        ...Array<Buffer>(5).fill(segment(0xe1, Buffer.from('Exif\0\0'), tiff())),
        end,
      ]),
    ],
    [
      'padding before a marker without end',
      Buffer.concat([start, Buffer.alloc(2000, 0xff), Buffer.from([0xd9])]),
    ],
    ['more extents in all items than any photo has', heic({ extraExtents: 3000 })],
    ['a directory outside the camera data', broken((data) => data.writeUInt32LE(9000, 4))],
    ['a directory of endless entries', broken((data) => data.writeUInt16LE(60000, 8))],
    // The first directory names itself as the next one.
    ['directories in a circle', broken((data) => data.writeUInt32LE(8, 8 + 2 + 24))],
    // The second GPS entry points its value far outside.
    ['a position outside the camera data', broken((data) => data.writeUInt32LE(9000, 60))],
    ['a png cut short', png().subarray(0, 40)],
    ['a png with no end', Buffer.concat([png().subarray(0, 8), chunk('IDAT', Buffer.alloc(1))])],
    ['a webp that states more than it holds', webp().subarray(0, 40)],
    ['camera data of a heic that is not located', heic({ unlocated: true })],
    ['a heic cut short', heic().subarray(0, 50)],
    ['a later directory with more entries than any camera writes', halfDirectory(600)],
    ['a later directory that ends before its last entry', halfDirectory(40)],
  ])('refuses %s', async (_name, input) => {
    const format = photoFormatOf(input);
    expect(format).toBeDefined();

    expect(await removePhotoLocation(Buffer.from(input), format ?? 'jpeg')).toEqual({ ok: false });
  });

  it.each([
    ['a PDF', Buffer.from('%PDF-1.7 and more')],
    ['a phone video', Buffer.from('\0\0\0 ftypisom')],
    ['nothing', Buffer.alloc(0)],
  ])('does not take %s for a photo', (_name, input) => {
    expect(photoFormatOf(input)).toBeUndefined();
  });
});
