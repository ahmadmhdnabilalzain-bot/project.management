/** A drawing never leaves anything out in silence (RULINGS §22): a part that is gone is refused. */
import { PDFDocument, PDFName, PDFRef } from '@cantoo/pdf-lib';
import { deflateSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  appended,
  type Objects,
  onePage,
  rawPdf,
  SQUARE,
  stream,
} from '../../../../test/support/overlay-raw.js';
import { type StampHarness, stampHarness } from '../../../../test/support/overlay-stamping.js';

let harness: StampHarness;

beforeAll(async () => {
  harness = await stampHarness('silent-loss');
});

const many = Array.from(
  { length: 4000 },
  (_, i) => `${String(i % 190)} ${String((i * 7) % 190)} 3 3 re f`,
).join('\n');
const packed = deflateSync(Buffer.from(many));
const flate = (bytes: Buffer, entries = '') => stream(bytes, `/Filter/FlateDecode${entries}`);
const FORM = '/Type/XObject/Subtype/Form/BBox[0 0 200 200]';

const page = (entries: string, extra: Objects = {}): Objects => ({
  ...onePage(SQUARE),
  3: `<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]${entries}>>`,
  ...extra,
});

const annotated = (annotation: string, extra: Objects = {}): Objects =>
  page('/Resources<<>>/Contents 4 0 R/Annots[9 0 R]', {
    9: `<</Type/Annot/F 4/Rect[10 10 90 90]${annotation}>>`,
    ...extra,
  });
const MARK = { 5: stream('0 g 0 0 9 9 re f', '/Type/XObject/Subtype/Form/BBox[0 0 9 9]') };

const canonicalize = (objects: Objects) => harness.compositor.canonicalize(rawPdf(objects));

describe('a page stream that is cut short', () => {
  it.each<[string, Objects]>([
    ['halfway', onePage(flate(packed.subarray(0, packed.length >> 1)))],
    ['before its checksum', onePage(flate(packed.subarray(0, packed.length - 4)))],
    [
      'as the second of two',
      page('/Resources<<>>/Contents[4 0 R 5 0 R]', { 5: flate(packed.subarray(0, 100)) }),
    ],
    [
      'inside a form',
      page('/Resources<</XObject<</F 5 0 R>>>>/Contents 4 0 R', {
        4: stream('/F Do'),
        5: flate(packed.subarray(0, 200), FORM),
      }),
    ],
  ])('is refused: cut %s', async (_where, objects) => {
    await expect(canonicalize(objects)).rejects.toMatchObject({ code: 'SOURCE_DAMAGED' });
  });
});

describe('a part that the file names and does not hold', () => {
  it.each<[string, Objects]>([
    ['the only content stream', page('/Resources<<>>/Contents 99 0 R')],
    ['a page', { ...page(''), 2: '<</Type/Pages/Kids[3 0 R 98 0 R]/Count 2>>' }],
    [
      'the soft mask of an image',
      page('/Resources<</XObject<</P 5 0 R>>>>/Contents 4 0 R', {
        5: stream(
          '0',
          '/Type/XObject/Subtype/Image/Width 1/Height 1/BitsPerComponent 8/ColorSpace/DeviceGray/SMask 99 0 R',
        ),
      }),
    ],
    ['one content stream of two', page('/Resources<<>>/Contents[4 0 R 99 0 R]')],
    ['an image or form', page('/Resources<</XObject<</F 99 0 R>>>>/Contents 4 0 R')],
    [
      'a form that is named ProcSet',
      page('/Resources<</XObject<</ProcSet 99 0 R>>>>/Contents 4 0 R'),
    ],
    ['an appearance', annotated('/Subtype/Square/AP<</N 99 0 R>>')],
    ['the appearance of a state', annotated('/Subtype/Square/AP<</N<</On 99 0 R>>>>/AS/On')],
    ['the appearance of an empty field', annotated('/Subtype/Widget/FT/Tx/AP<</N 99 0 R>>')],
  ])('is refused: %s', async (_what, objects) => {
    await expect(canonicalize(objects)).rejects.toMatchObject({ code: 'SOURCE_DAMAGED' });
  });

  it.each<[string, string]>([
    ['a state the appearances do not have', '/AP<</N<</On 5 0 R>>>>/AS/Yes'],
    ['no state at all among several', '/AP<</N<</On 5 0 R>>>>'],
  ])('is refused: %s', async (_what, appearance) => {
    await expect(
      canonicalize(annotated(`/Subtype/Square${appearance}`, MARK)),
    ).rejects.toMatchObject({ code: 'SOURCE_UNFLATTENABLE' });
  });
});

/** A later save that deletes object 4: its old bytes stay, and nothing may draw them. */
function withObjectDeleted(pdf: Buffer): Buffer {
  const previous = /startxref\n(\d+)\n%%EOF\n$/.exec(pdf.toString('latin1'))?.[1] ?? '';
  const update =
    'xref\n0 1\n0000000004 65535 f \n4 1\n0000000000 00001 f \n' +
    `trailer\n<</Size 5/Root 1 0 R/Prev ${previous}>>\nstartxref\n${String(pdf.length)}\n%%EOF\n`;
  return Buffer.concat([pdf, Buffer.from(update)]);
}

describe('a part that a later save deleted', () => {
  it('is refused, although its bytes are still in the file', async () => {
    const source = withObjectDeleted(rawPdf(onePage(SQUARE)));
    await expect(harness.compositor.canonicalize(source)).rejects.toMatchObject({
      code: 'SOURCE_DAMAGED',
    });
  });
});

/** A second definition of an object, written after the end where nothing points at it. */
const afterTheEnd = (objects: Objects, n: number, body: string) =>
  appended(rawPdf(objects), n, body);

const DEAD_PAGE = '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Resources<<>>/Contents 99 0 R>>';
const SOUND_PAGE = '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Resources<<>>/Contents 4 0 R>>';

describe('an object that is defined twice', () => {
  it('is read where the cross-reference points, so a later copy hides nothing', async () => {
    const source = afterTheEnd(page('/Contents 99 0 R'), 3, SOUND_PAGE);

    await expect(harness.compositor.canonicalize(source)).rejects.toMatchObject({
      code: 'SOURCE_DAMAGED',
    });
  });

  it('is read where the cross-reference points, so a later copy spoils nothing', async () => {
    const source = afterTheEnd(page('/Resources<<>>/Contents 4 0 R'), 3, DEAD_PAGE);

    await expect(harness.compositor.canonicalize(source)).resolves.toMatchObject({
      hiddenLayers: 0,
    });
  });

  it('is the newer one after an ordinary incremental save', async () => {
    const before = rawPdf(page('/Resources<<>>/Contents 99 0 R'));
    const previous = /startxref\n(\d+)\n%%EOF\n$/.exec(before.toString('latin1'))?.[1] ?? '';
    const saved = appended(before, 3, SOUND_PAGE);
    const at = before.length;
    const update =
      `xref\n3 1\n${String(at).padStart(10, '0')} 00000 n \n` +
      `trailer\n<</Size 5/Root 1 0 R/Prev ${previous}>>\nstartxref\n${String(saved.length)}\n%%EOF\n`;

    await expect(
      harness.compositor.canonicalize(Buffer.concat([saved, Buffer.from(update)])),
    ).resolves.toMatchObject({ hiddenLayers: 0 });
  });

  it('is found in a file with bytes before its header', async () => {
    const source = Buffer.concat([Buffer.from('junk\n'), rawPdf(onePage(SQUARE))]);

    await expect(harness.compositor.canonicalize(source)).resolves.toMatchObject({
      hiddenLayers: 0,
    });
  });
});

describe('a header that is not one', () => {
  it('before the real one, moves no offset', async () => {
    const source = Buffer.concat([Buffer.from('%PDF-x\n'), rawPdf(onePage(SQUARE))]);

    await expect(harness.compositor.canonicalize(source)).resolves.toMatchObject({
      hiddenLayers: 0,
    });
  });
});

describe('a part that is gone from a file with compressed objects', () => {
  it('is refused', async () => {
    const document = await PDFDocument.create();
    document.addPage([200, 200]).node.set(PDFName.of('Contents'), PDFRef.of(999));

    await expect(
      harness.compositor.canonicalize(await document.save({ useObjectStreams: true })),
    ).rejects.toMatchObject({ code: 'SOURCE_DAMAGED' });
  });
});

describe('what only looks like a missing part', () => {
  it.each<[string, Objects]>([
    ['a blank page', page('/Resources<<>>')],
    [
      'a box that is not ticked',
      annotated('/Subtype/Widget/FT/Btn/V/Off/AS/Off/AP<</N<</On 5 0 R>>>>', MARK),
    ],
    ['an empty field with no appearance', annotated('/Subtype/Widget/FT/Tx')],
    ['a link to a place that is gone', annotated('/Subtype/Link/Dest 99 0 R/A 98 0 R/P 97 0 R')],
    [
      'what a drawing says about itself',
      page('/Resources<</XObject<</F 5 0 R>>/ProcSet 97 0 R>>/Contents 4 0 R', {
        5: stream('', `${FORM}/Metadata 99 0 R/PieceInfo 98 0 R`),
      }),
    ],
    [
      'the look of a mark while it is pressed or pointed at',
      annotated('/Subtype/Square/AP<</N 5 0 R/D 99 0 R/R 98 0 R>>', MARK),
    ],
  ])('is accepted: %s', async (_what, objects) => {
    await expect(canonicalize(objects)).resolves.toMatchObject({ hiddenLayers: 0 });
  });
});
