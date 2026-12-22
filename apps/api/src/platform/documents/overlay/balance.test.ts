import {
  decodePDFRawStream,
  PDFArray,
  PDFDocument,
  PDFName,
  type PDFRawStream,
} from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { balanceContent } from './balance.js';

const STRAY = 'Q 0 0 9 9 re f';
const BOX = { BBox: [0, 0, 9, 9] };

describe('what counts as drawn', () => {
  /** Where a viewer would find a stream to draw, whatever the stream says of itself. */
  const uses: readonly [string, (document: PDFDocument) => void][] = [
    [
      'a form without a box',
      (document) => {
        const form = document.context.stream(STRAY, { Type: 'XObject', Subtype: 'Form' });
        document.context.register(form);
      },
    ],
    [
      'a form that also claims to be a shading pattern',
      (document) => {
        const entries = { ...BOX, Subtype: 'Form', PatternType: 2 };
        document.context.register(document.context.stream(STRAY, entries));
      },
    ],
    [
      'a stream that a page lists as an object to draw',
      (document) => {
        const ref = document.context.register(document.context.stream(STRAY));
        document.addPage().node.newXObject('F', ref);
      },
    ],
    [
      'a glyph of a font written inside the resources',
      (document) => {
        const glyph = document.context.register(document.context.stream(STRAY));
        const font = { Type: 'Font', CharProcs: { a: glyph } };
        document
          .addPage()
          .node.set(PDFName.of('Resources'), document.context.obj({ Font: { F: font } }));
      },
    ],
  ];

  it.each(uses)('checks %s', async (_name, use) => {
    const document = await PDFDocument.create();
    use(document);
    expect(() => {
      balanceContent(document);
    }).toThrow(expect.objectContaining({ code: 'SOURCE_UNSAFE_CONTENT' }));
  });

  it('leaves the data of an image alone', async () => {
    const document = await PDFDocument.create();
    const image = document.context.stream('Q Q ((', { Type: 'XObject', Subtype: 'Image' });
    document.addPage().node.newXObject('I', document.context.register(image));
    expect(() => {
      balanceContent(document);
    }).not.toThrow();
  });
});

describe('closing what a page leaves open', () => {
  it('leaves a stream that another page shares as it was', async () => {
    const document = await PDFDocument.create();
    const { context } = document;
    const shared = context.register(context.flateStream('0 0 9 9 re f'));
    const opening = context.register(context.flateStream('q 2 0 0 2 0 0 cm'));
    const [first, second] = [document.addPage(), document.addPage()];
    first.node.set(PDFName.of('Contents'), context.obj([opening, shared]));
    second.node.set(PDFName.of('Contents'), shared);

    balanceContent(document);

    const drawn = (stream: unknown) =>
      Buffer.from(decodePDFRawStream(stream as PDFRawStream).decode()).toString();
    expect(drawn(context.lookup(shared))).toBe('0 0 9 9 re f');
    expect(second.node.get(PDFName.of('Contents'))).toBe(shared);
    const closed = first.node.lookup(PDFName.of('Contents'), PDFArray).asArray();
    expect(closed).toHaveLength(3);
    expect(drawn(context.lookup(closed[2]))).toBe('\nQ');
  });
});
