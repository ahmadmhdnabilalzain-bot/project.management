/** The smallest photos the readers accept; no picture in them could be shown. */
import { crc32 } from 'node:zlib';
import { box } from '../media/iso-media.fixture.js';
import { PNG_SIGNATURE } from './png.js';

/** Stands for the figures of a position, so a test can look for them. */
export const LATITUDE = 'N25.0807-LATITUDE';
export const CAMERA = 'A phone of ten';
export const PLACE_TEXT = '<x:xmpmeta>25,4.842N</x:xmpmeta>';
export const PIXELS = 'PIXELS';

const text = (value: string) => Buffer.from(value, 'latin1');

function numbers(little: boolean) {
  const u16 = (value: number) => {
    const out = Buffer.alloc(2);
    if (little) out.writeUInt16LE(value);
    else out.writeUInt16BE(value);
    return out;
  };
  const u32 = (value: number) => {
    const out = Buffer.alloc(4);
    if (little) out.writeUInt32LE(value);
    else out.writeUInt32BE(value);
    return out;
  };
  const entry = (tag: number, type: number, count: number, value: number) =>
    Buffer.concat([u16(tag), u16(type), u32(count), u32(value)]);
  return { u16, u32, entry };
}

/** Camera data: a first directory with the camera's name and a pointer to a GPS directory. */
export function tiff(little = true, thumbnail: { next?: number; position?: number } = {}): Buffer {
  const { u16, u32, entry } = numbers(little);
  const name = text(`${CAMERA}\0`);
  const figures = text(LATITUDE);
  const directory = (entries: Buffer[], next = 0) =>
    Buffer.concat([u16(entries.length), ...entries, u32(next)]);
  const size = (entries: number) => 2 + entries * 12 + 4;
  const first = 8;
  const gps = first + size(2);
  const nameAt = gps + size(2);
  const figuresAt = nameAt + name.length;
  return Buffer.concat([
    text(little ? 'II' : 'MM'),
    u16(42),
    u32(first),
    directory(
      [entry(0x0110, 2, name.length, nameAt), entry(0x8825, 4, 1, thumbnail.position ?? gps)],
      thumbnail.next,
    ),
    directory([entry(1, 2, 2, 0x4e000000), entry(2, 2, figures.length, figuresAt)]),
    name,
    figures,
  ]);
}

/** Camera data whose first directory points this many times at the one GPS directory. */
export function pointingOften(times: number): Buffer {
  const { u16, u32, entry } = numbers(true);
  const figures = text(LATITUDE);
  const gps = 8 + 2 + times * 12 + 4;
  const figuresAt = gps + 2 + 10 * 12 + 4;
  return Buffer.concat([
    text('II'),
    u16(42),
    u32(8),
    u16(times),
    ...Array<Buffer>(times).fill(entry(0x8825, 4, 1, gps)),
    u32(0),
    u16(10),
    ...Array<Buffer>(10).fill(entry(2, 2, figures.length, figuresAt)),
    u32(0),
    figures,
  ]);
}

export function segment(marker: number, ...parts: readonly Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
}

export function jpeg(parts: { exif?: Buffer; trailer?: Buffer } = {}): Buffer {
  const { exif = tiff(), trailer = Buffer.alloc(0) } = parts;
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xe1, text('Exif\0\0'), exif),
    segment(0xe1, text('http://ns.adobe.com/xap/1.0/\0'), text(PLACE_TEXT)),
    segment(0xed, text(PLACE_TEXT)),
    segment(0xfe, text(PLACE_TEXT)),
    segment(0xda, Buffer.alloc(6)),
    // Picture data with a stuffed `FF 00` and a restart marker, then a second scan.
    text(PIXELS),
    Buffer.from([0xff, 0x00, 0xff, 0xd0]),
    segment(0xda, Buffer.alloc(6)),
    text(PIXELS),
    Buffer.from([0xff, 0xd9]),
    trailer,
  ]);
}

export function chunk(type: string, body: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  const named = Buffer.concat([text(type), body]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(named));
  return Buffer.concat([length, named, sum]);
}

export function png(trailer = Buffer.alloc(0)): Buffer {
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', Buffer.alloc(13)),
    chunk('eXIf', tiff(false)),
    chunk('iTXt', text(`XML:com.adobe.xmp\0${PLACE_TEXT}`)),
    chunk('IDAT', text(PIXELS)),
    chunk('IEND', Buffer.alloc(0)),
    trailer,
  ]);
}

function riffChunk(type: string, body: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32LE(body.length);
  return Buffer.concat([text(type), length, body, Buffer.alloc(body.length % 2)]);
}

export function webp(trailer = Buffer.alloc(0)): Buffer {
  const body = Buffer.concat([
    text('WEBP'),
    riffChunk('VP8 ', text(PIXELS)),
    riffChunk('EXIF', tiff()),
    riffChunk('XMP ', text(PLACE_TEXT)),
  ]);
  return Buffer.concat([riffChunk('RIFF', body), trailer]);
}

const u16 = numbers(false).u16;
const u32 = numbers(false).u32;
const full = (version: number) => Buffer.from([version, 0, 0, 0]);

/** One picture item, one camera data item and one XMP item, all in the media data. */
export function heic(
  options: {
    unlocated?: boolean;
    inner?: boolean;
    extraExtents?: number;
    /** The XMP item states no length, which means all the rest of the file. */
    openText?: boolean;
  } = {},
): Buffer {
  const ftyp = box('ftyp', text('heic'), u32(0));
  const items = [
    { id: 1, type: 'hvc1', data: text(PIXELS) },
    { id: 2, type: 'Exif', data: Buffer.concat([u32(0), tiff(false)]) },
    { id: 3, type: 'mime', data: text(PLACE_TEXT) },
  ];
  const mdat = box('mdat', ...items.map((item) => item.data));
  const iinf = box(
    'iinf',
    full(0),
    u16(items.length),
    ...items.map((item) => box('infe', full(2), u16(item.id), u16(0), text(item.type), text('\0'))),
  );
  const located = options.unlocated === true ? items.slice(0, 1) : items;
  let at = ftyp.length + 8;
  const places = located.map((item) => {
    const length = options.openText === true && item.type === 'mime' ? 0 : item.data.length;
    const place = Buffer.concat([u16(item.id), u16(0), u16(1), u32(at), u32(length)]);
    at += item.data.length;
    return place;
  });
  // Two further items, each listing this many extents of no length.
  const extents = options.extraExtents ?? 0;
  const extra = (extents === 0 ? [] : [8, 9]).map((id) =>
    Buffer.concat([u16(id), u16(0), u16(extents), Buffer.alloc(extents * 8)]),
  );
  const iloc = box(
    'iloc',
    full(0),
    Buffer.from([0x44, 0]),
    u16(located.length + extra.length),
    ...places,
    ...extra,
  );
  const maker = options.inner === true ? [box('uuid', text(LATITUDE))] : [];
  const meta = box('meta', full(0), iinf, iloc, ...maker);
  return Buffer.concat([ftyp, mdat, meta, box('uuid', text(PLACE_TEXT))]);
}
