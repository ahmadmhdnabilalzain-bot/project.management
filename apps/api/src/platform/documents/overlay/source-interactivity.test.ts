/**
 * What a source file carries beside its drawing must not reach the result as something that can
 * cover or change a stamp, or run.
 */
import { PDFDocument, PDFName, PDFString } from '@cantoo/pdf-lib';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  addScripts,
  annotate,
  HIDDEN,
  interactiveParts,
  NO_ROTATE,
  NO_VIEW,
  PRINT,
} from '../../../../test/support/overlay-annotations.js';
import { overlayPdf, seenText, sourcePdf } from '../../../../test/support/overlay-fixtures.js';
import { composeOverlay } from './compose.js';
import { flattenSource } from './flatten.js';
import { readPageFrames } from './load.js';

/** The stamp goes a tenth in from the left and a fifth down: (84, 476) on this sheet. */
const STAMP = { text: 'STAMP', across: 0.1, down: 0.2 };
const OVER_THE_STAMP: [number, number, number, number] = [0, 0, 842, 595];

async function flatten(document: PDFDocument, pageNumbers: readonly number[] = [1]) {
  // What the canonical copy is made of, without the qpdf rewrite before it.
  const { canonical: source } = await flattenSource(await document.save());
  const frames = await readPageFrames(source);
  const overlay = await overlayPdf(
    frames.filter((_, index) => pageNumbers.includes(index + 1)),
    [STAMP],
  );
  return composeOverlay({ canonical: source, overlay, pageNumbers });
}

const texts = async (pdf: Uint8Array) => (await seenText(pdf)).map((item) => item.text);
const sheet = () => sourcePdf([{ size: [842, 595] }]);

/** The file's bytes with every compressed stream unpacked, so nothing hides from a search. */
function everything(pdf: Uint8Array): string {
  const raw = Buffer.from(pdf).toString('latin1');
  const unpacked = [...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].map(
    ([, body = '']) => {
      try {
        return inflateSync(Buffer.from(body, 'latin1')).toString('latin1');
      } catch {
        return '';
      }
    },
  );
  return [raw, ...unpacked].join('\n');
}

describe('annotations, forms and scripts of the source', () => {
  it('cannot cover the stamp: an annotation becomes part of the drawing under it', async () => {
    const document = await sheet();
    await annotate(document, 0, { text: 'COVER', rect: OVER_THE_STAMP });

    const out = await flatten(document);

    await expect(interactiveParts(out)).resolves.toMatchObject({ annotations: 0 });
    // Content order is paint order: what comes later is on top.
    expect(await texts(out)).toEqual(['SOURCE1', 'COVER', 'STAMP']);
  });

  it('keeps a printable annotation where it looked, on a page that gets no stamp too', async () => {
    const document = await sourcePdf([{ size: [842, 595] }, { size: [842, 595], rotate: 90 }]);
    await annotate(document, 1, { text: 'CLOUD', rect: [100, 200, 300, 260] });

    const out = await flatten(document, [1]);

    const cloud = (await seenText(out)).find((item) => item.text === 'CLOUD');
    // (102, 202) on the sheet, seen after the quarter turn.
    expect(cloud).toMatchObject({ page: 2, turn: 90 });
    expect(cloud?.across).toBeCloseTo(202 / 595, 3);
    expect(cloud?.down).toBeCloseTo(102 / 842, 3);
  });

  it('keeps an annotation that does not turn with its page upright', async () => {
    const document = await sourcePdf([{ size: [842, 595], rotate: 90 }]);
    await annotate(document, 0, {
      text: 'UPRIGHT',
      rect: [100, 200, 300, 260],
      flags: PRINT | NO_ROTATE,
    });

    const out = await flatten(document);

    const note = (await seenText(out)).find((item) => item.text === 'UPRIGHT');
    // It hangs from the rectangle's top left corner (100, 260), seen at (260, 100).
    expect(note).toMatchObject({ turn: 0 });
    expect(note?.across).toBeCloseTo(262 / 595, 3);
    expect(note?.down).toBeCloseTo(158 / 842, 3);
  });

  it.each([
    ['hidden', PRINT | HIDDEN],
    ['not viewable', PRINT | NO_VIEW],
  ])('drops an annotation that is %s', async (_name, flags) => {
    const document = await sheet();
    await annotate(document, 0, { text: 'SECRETNOTE', rect: [10, 10, 200, 60], flags });

    const out = await flatten(document);

    expect(await texts(out)).toEqual(['SOURCE1', 'STAMP']);
    await expect(interactiveParts(out)).resolves.toMatchObject({ annotations: 0 });
  });

  it('draws an annotation that only the screen shows', async () => {
    const document = await sheet();
    await annotate(document, 0, { text: 'SCREENNOTE', rect: [10, 10, 200, 60], flags: 0 });

    const out = await flatten(document);

    expect(await texts(out)).toEqual(['SOURCE1', 'SCREENNOTE', 'STAMP']);
    await expect(interactiveParts(out)).resolves.toMatchObject({ annotations: 0 });
  });

  it('draws a filled form field and removes the form', async () => {
    const document = await sheet();
    const field = document.getForm().createTextField('approved_by');
    field.setText('FIELDVALUE');
    field.addToPage(document.getPage(0), { x: 100, y: 300, width: 200, height: 30 });

    const out = await flatten(document);

    expect(await texts(out)).toEqual(['SOURCE1', 'FIELDVALUE', 'STAMP']);
    await expect(interactiveParts(out)).resolves.toMatchObject({ annotations: 0, formFields: 0 });
  });

  it('removes open actions, scripts and outlines, their bytes included', async () => {
    const document = await sheet();
    addScripts(document);
    const source = await document.save();
    expect(everything(source)).toContain('SCRIPT-MARKER');

    const out = await flatten(document);

    expect(everything(out)).not.toContain('SCRIPT-MARKER');
    await expect(interactiveParts(out)).resolves.toMatchObject({
      openAction: null,
      outline: null,
    });
  });

  it('keeps the layers of a drawing, so a hidden one stays hidden', async () => {
    const document = await sheet();
    const layer = document.context.register(
      document.context.obj({ Type: 'OCG', Name: PDFString.of('Draft') }),
    );
    document.catalog.set(
      PDFName.of('OCProperties'),
      document.context.obj({ OCGs: [layer], D: { OFF: [layer] } }),
    );

    const out = await flatten(document);

    const result = await PDFDocument.load(out);
    expect(result.catalog.get(PDFName.of('OCProperties'))).toBeDefined();
  });

  it.each([
    [
      'a printable annotation that has no appearance',
      async (document: PDFDocument) =>
        annotate(document, 0, { text: 'x', rect: [0, 0, 9, 9], withoutAppearance: true }),
    ],
    [
      'a form that leaves its appearances to the viewer',
      (document: PDFDocument) => {
        document.catalog.set(
          PDFName.of('AcroForm'),
          document.context.obj({ Fields: [], NeedAppearances: true }),
        );
        return Promise.resolve();
      },
    ],
    [
      'a form that only a form engine can draw',
      (document: PDFDocument) => {
        document.catalog.set(PDFName.of('AcroForm'), document.context.obj({ Fields: [], XFA: [] }));
        return Promise.resolve();
      },
    ],
  ])('refuses %s', async (_name, spoil) => {
    const document = await sheet();
    await spoil(document);
    await expect(flatten(document)).rejects.toMatchObject({ code: 'SOURCE_UNFLATTENABLE' });
  });

  it('refuses an appearance that says it is something else', async () => {
    const document = await sheet();
    const entries = { Subtype: 'Image', BBox: [0, 0, 9, 9] };
    const appearance = document.context.register(document.context.stream('q Q', entries));
    const annotation = { Type: 'Annot', Subtype: 'Square', F: 4, Rect: OVER_THE_STAMP };
    const written = document.context.obj({ ...annotation, AP: { N: appearance } });
    document.getPage(0).node.addAnnot(document.context.register(written));
    await expect(flatten(document)).rejects.toMatchObject({ code: 'SOURCE_UNFLATTENABLE' });
  });

  it('drops a link, which has no look of its own', async () => {
    const document = await sheet();
    await annotate(document, 0, {
      text: 'x',
      rect: [0, 0, 9, 9],
      subtype: 'Link',
      withoutAppearance: true,
    });
    await expect(interactiveParts(await flatten(document))).resolves.toMatchObject({
      annotations: 0,
    });
  });
});
