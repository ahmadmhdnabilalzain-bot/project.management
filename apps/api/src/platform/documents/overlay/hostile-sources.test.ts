/**
 * Files built to make the stamped copy differ from what was reviewed, or to hide the stamp.
 * Judged by what pdf.js and Poppler paint.
 */
import { PDFDocument } from '@cantoo/pdf-lib';
import { deflateSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  expectDrawingAndStamp,
  type StampHarness,
  stampHarness,
} from '../../../../test/support/overlay-stamping.js';
import { colourAt, RENDERERS } from '../../../../test/support/overlay-pixels.js';
import {
  appended,
  type Objects,
  onePage,
  predictorStream,
  rawPdf,
  SQUARE,
  stream,
} from '../../../../test/support/overlay-raw.js';
import type { OverlayCompositor } from './sandbox.js';

let harness: StampHarness;
let compositor: OverlayCompositor;
let stampFor: StampHarness['stampFor'];
let stamped: StampHarness['stamped'];

beforeAll(async () => {
  harness = await stampHarness('hostile');
  ({ compositor, stampFor, stamped } = harness);
});

const form = (contents: string, entries = '') =>
  stream(contents, `/Type/XObject/Subtype/Form/BBox[0 0 200 200]${entries}`);

/** A page whose drawing is inside a form inside the page. */
const nested = (contents: string): Objects => ({
  ...onePage('/F Do'),
  3: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Resources<</XObject<</F 5 0 R>>>>/Contents 4 0 R>>',
  5: form(contents),
});

describe('a source built to mislead', () => {
  it('is read through its cross-reference, not by the last definition in the file', async () => {
    const source = appended(rawPdf(onePage(SQUARE)), 4, stream('0 g 0 0 200 200 re f'));
    const { canonical, out } = await stamped(source);
    for (const render of Object.values(RENDERERS)) {
      expect(colourAt(await render(canonical, 1), 100, 30)).toBe('white');
    }
    await expectDrawingAndStamp(out);
  });

  it('keeps a drawing that is stored with a predictor', async () => {
    const { out } = await stamped(rawPdf(onePage(predictorStream(SQUARE))));
    await expectDrawingAndStamp(out);
  });

  it.each([
    ['its page', onePage(`${SQUARE} Q Q Q 0.001 0 0 0.001 0 0 cm`)],
    ['a form inside it', nested(`${SQUARE} Q Q Q 0.001 0 0 0.001 0 0 cm`)],
    ['its page, closing marked content it never opened', onePage(`${SQUARE} EMC`)],
    ['an operator no reader knows', onePage(`${SQUARE} QQ`)],
    ['an image whose data could end early', onePage('BI /W 1 /H 1 /BPC 8 /CS /G ID aEI EI Q')],
  ])('refuses one that restores state it never saved, in %s', async (_name, objects) => {
    await expect(compositor.canonicalize(rawPdf(objects))).rejects.toMatchObject({
      code: 'SOURCE_UNSAFE_CONTENT',
    });
  });

  it.each([
    ['a transformation on the page', onePage(`${SQUARE} 0.001 0 0 0.001 0 0 cm`)],
    ['a state left open on the page', onePage(`${SQUARE} 0.001 0 0 0.001 0 0 cm q`)],
    ['a state left open in a form', nested(`${SQUARE} 0 0 1 1 re W n q`)],
    [
      'a hidden layer left open',
      {
        ...onePage(`${SQUARE} /OC /L BDC`),
        1: '<</Type/Catalog/Pages 2 0 R/OCProperties<</OCGs[5 0 R]/D<</OFF[5 0 R]>>>>>>',
        3: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Resources<</Properties<</L 5 0 R>>>>/Contents 4 0 R>>',
        5: '<</Type/OCG/Name(Draft)>>',
      },
    ],
    [
      'a page colour space of its own',
      {
        ...onePage(SQUARE),
        3: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Resources<<>>/Group<</S/Transparency/CS/DeviceGray>>/Contents 4 0 R>>',
      },
    ],
  ])('shows the stamp over %s', async (_name, objects) => {
    await expectDrawingAndStamp((await stamped(rawPdf(objects))).out);
  });

  it('shows the stamp over an annotation that covers the page', async () => {
    const source = rawPdf({
      ...onePage(SQUARE),
      3: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Resources<<>>/Contents 4 0 R/Annots[5 0 R]>>',
      5: '<</Type/Annot/Subtype/Square/F 4/Rect[110 0 200 100]/AP<</N 6 0 R>>>>',
      6: form('1 g 0 0 200 200 re f', '/Resources<<>>'),
    });
    await expectDrawingAndStamp((await stamped(source)).out);
  });
});

describe('a source that is merely unusual', () => {
  const twoPages = (second: string, contents: Objects): Objects => ({
    1: '<</Type/Catalog/Pages 2 0 R>>',
    2: `<</Type/Pages/Kids[3 0 R ${second}]/Count 2>>`,
    3: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Resources<<>>/Contents 4 0 R>>',
    ...contents,
  });

  it('stamps a sheet with nothing drawn on it', async () => {
    const { out } = await stamped(rawPdf(onePage('')));
    for (const render of Object.values(RENDERERS)) {
      const picture = await render(out, 1);
      expect(colourAt(picture, 60, 140)).toBe('white');
      expect(colourAt(picture, 150, 150)).toBe('red');
    }
  });

  it.each([
    ['one page listed twice', twoPages('3 0 R', { 4: stream(SQUARE) })],
    [
      'two pages that share a list of streams',
      twoPages('5 0 R', {
        3: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Resources<<>>/Contents 6 0 R>>',
        4: stream(SQUARE),
        5: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Resources<<>>/Contents 6 0 R>>',
        6: '[4 0 R]',
      }),
    ],
  ])('stamps %s', async (_name, objects) => {
    const { out, pages } = await stamped(rawPdf(objects));
    expect(pages).toBe(2);
    await expectDrawingAndStamp(out, 1);
    await expectDrawingAndStamp(out, 2);
  });

  it('keeps a shared stream on the page that gets no stamp', async () => {
    const source = rawPdf(
      twoPages('5 0 R', {
        4: stream(SQUARE),
        5: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Resources<<>>/Contents 4 0 R>>',
      }),
    );
    const { canonical } = await compositor.canonicalize(source);
    const out = await compositor.compose({
      canonical,
      overlay: await stampFor([{ width: 200, height: 200 }]),
      pageNumbers: [1],
    });
    for (const render of Object.values(RENDERERS)) {
      expect(colourAt(await render(out, 2), 60, 140)).toBe('black');
    }
  });

  it('refuses a damaged cross-reference rather than guess', async () => {
    const source = Buffer.from(
      rawPdf(onePage(SQUARE)).toString('latin1').replace('startxref\n', 'startxref\n9'),
      'latin1',
    );
    await expect(compositor.canonicalize(source)).rejects.toMatchObject({
      code: 'SOURCE_DAMAGED',
    });
  });

  const text = (pdf: Buffer, from: string | RegExp, to: string) =>
    Buffer.from(pdf.toString('latin1').replace(from, to), 'latin1');

  it.each([
    [
      'a stream whose length is wrong',
      rawPdf(onePage(Buffer.from(`<</Length 3>>\nstream\n${SQUARE}\nendstream`))),
    ],
    [
      'an object that is not where the cross-reference says',
      text(
        rawPdf(onePage(SQUARE, { 5: '<<>>' })),
        /(\d{10}) (00000 n \n)(?=\d{10} 00000 n \ntrailer)/,
        '0000000009 $2',
      ),
    ],
  ])('refuses %s, which would be drawn in part', async (_name, source) => {
    await expect(compositor.canonicalize(source)).rejects.toMatchObject({
      code: 'SOURCE_DAMAGED',
    });
  });

  it('stamps a sheet whose corner is not at zero', async () => {
    const source = rawPdf({
      ...onePage(`1 0 0 1 100 100 cm ${SQUARE}`),
      3: '<</Type/Page/Parent 2 0 R/MediaBox[100 100 300 300]/Resources<<>>/Contents 4 0 R>>',
    });
    await expectDrawingAndStamp((await stamped(source)).out);
  });

  it('keeps an image written into the drawing', async () => {
    const image = `q 80 0 0 80 20 20 cm BI /W 1 /H 1 /BPC 8 /CS /G ID \x00 EI Q`;
    await expectDrawingAndStamp((await stamped(rawPdf(onePage(image)))).out);
  });

  it('refuses a password-protected file', async () => {
    const document = await PDFDocument.create();
    document.addPage([200, 200]);
    document.encrypt({ userPassword: 'open-me', ownerPassword: 'own-me' });
    await expect(compositor.canonicalize(await document.save())).rejects.toMatchObject({
      code: 'SOURCE_ENCRYPTED',
    });
  });

  it('stops a file that unpacks far past the limits', async () => {
    const bomb = stream(deflateSync(Buffer.alloc(900 * 2 ** 20, ' ')), '/Filter/FlateDecode');
    await expect(compositor.canonicalize(rawPdf(onePage(bomb)))).rejects.toMatchObject({
      name: 'OverlayError',
    });
  }, 60_000);

  it.each([
    ['is not a PDF', new Uint8Array([1, 2, 3])],
    [
      'has a page with nothing on it',
      rawPdf({ ...onePage(''), 3: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>' }),
    ],
  ])('blames an overlay that %s on us, not on the source', async (_name, overlay) => {
    const { canonical } = await compositor.canonicalize(rawPdf(onePage(SQUARE)));
    await expect(
      compositor.compose({ canonical, overlay, pageNumbers: [1] }),
    ).rejects.toMatchObject({ code: 'OVERLAY_UNUSABLE' });
  });

  it('stamps only the canonical copy', async () => {
    const source = rawPdf({
      ...onePage(SQUARE),
      3: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Resources<<>>/Contents 4 0 R/Annots[5 0 R]>>',
      5: '<</Type/Annot/Subtype/Link/Rect[0 0 9 9]>>',
    });
    const overlay = await stampFor([{ width: 200, height: 200 }]);
    await expect(
      compositor.compose({ canonical: source, overlay, pageNumbers: [1] }),
    ).rejects.toMatchObject({ code: 'NOT_CANONICAL' });
  });
});
