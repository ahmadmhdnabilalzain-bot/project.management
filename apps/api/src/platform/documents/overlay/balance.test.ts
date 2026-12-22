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
  type Use = (document: PDFDocument) => void;
  const stream = (document: PDFDocument, entries: Record<string, unknown> = {}) =>
    document.context.register(document.context.stream(STRAY, entries as never));
  const withResources = (document: PDFDocument, resources: Record<string, unknown>) => {
    document.addPage().node.set(PDFName.of('Resources'), document.context.obj(resources as never));
  };
  const image = { Subtype: 'Image' };

  /** Every key under which a viewer finds something to run, whatever the stream says of itself. */
  const uses: readonly [string, Use][] = [
    [
      'a form without a box',
      (document) => {
        const form = stream(document, { Type: 'XObject', Subtype: 'Form' });
        withResources(document, { XObject: { F: form } });
      },
    ],
    [
      'a form that also claims to be a shading pattern',
      (document) => {
        const form = stream(document, { ...BOX, Subtype: 'Form', PatternType: 2 });
        withResources(document, { XObject: { F: form } });
      },
    ],
    [
      'a stream that a page lists as an object to draw',
      (document) => {
        document.addPage().node.newXObject('F', stream(document));
      },
    ],
    [
      'a glyph of a font written inside the resources',
      (document) => {
        const font = { Type: 'Font', CharProcs: { a: stream(document) } };
        withResources(document, { Font: { F: font } });
      },
    ],
    [
      'a glyph that claims to be an image',
      (document) => {
        withResources(document, { Font: { F: { CharProcs: { a: stream(document, image) } } } });
      },
    ],
    [
      'a tiling pattern that claims to be an image',
      (document) => {
        withResources(document, { Pattern: { P: stream(document, image) } });
      },
    ],
    [
      'the group of a soft mask that says nothing of itself',
      (document) => {
        const mask = { SMask: { S: 'Alpha', G: stream(document) } };
        withResources(document, { ExtGState: { G: mask } });
      },
    ],
    ...['Group', 'Image'].map((claim): [string, Use] => [
      `the group of a soft mask that claims to be a ${claim}`,
      (document) => {
        const entries = claim === 'Image' ? image : { ...BOX, Group: { S: 'Transparency' } };
        withResources(document, { ExtGState: { G: { SMask: { G: stream(document, entries) } } } });
      },
    ]),
    [
      'an image as an object that another place draws as a pattern',
      (document) => {
        const both = stream(document, image);
        withResources(document, { XObject: { I: both }, Pattern: { P: both } });
      },
    ],
  ];

  const run = (document: PDFDocument) => () => {
    balanceContent(document);
  };

  it.each(uses)('checks %s', async (_name, use) => {
    const document = await PDFDocument.create();
    use(document);
    expect(run(document)).toThrow(expect.objectContaining({ code: 'SOURCE_UNSAFE_CONTENT' }));
  });

  it.each([
    ['resources', 'Unheard'],
    ['resources', 'constructor'],
  ])('refuses a stream under a key of the %s that it does not know: %s', async (_where, key) => {
    const document = await PDFDocument.create();
    withResources(document, { [key]: { A: stream(document) } });
    expect(run(document)).toThrow(expect.objectContaining({ code: 'SOURCE_UNKNOWN_CONTENT' }));
  });

  it('passes by what is data by the key it is used under', async () => {
    const document = await PDFDocument.create();
    const data = () => document.context.register(document.context.stream('Q Q (('));
    const font = {
      FontDescriptor: { FontFile2: data() },
      ToUnicode: data(),
      Encoding: data(),
      DescendantFonts: [{ CIDToGIDMap: data(), FontDescriptor: { FontFile3: data() } }],
    };
    withResources(document, {
      Font: { F: font },
      ColorSpace: { C: ['ICCBased', data()] },
      Shading: { S: data() },
      Pattern: { P: { PatternType: 2, Shading: data() } },
      ExtGState: { G: { TR: data(), HT: data() } },
    });
    expect(run(document)).not.toThrow();
  });

  it('leaves the soft mask of an image alone', async () => {
    const document = await PDFDocument.create();
    const entries = { Type: 'XObject', Subtype: 'Image' };
    const mask = document.context.register(document.context.stream('Q Q ((', entries));
    const image = document.context.stream('Q', { ...entries, SMask: mask });
    document.addPage().node.newXObject('I', document.context.register(image));
    expect(() => {
      balanceContent(document);
    }).not.toThrow();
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

describe('a stream that is used in many places', () => {
  it('is written again once, however often it is named', async () => {
    const document = await PDFDocument.create();
    const { context } = document;
    const bytes = 'BI /W 1 /H 1 /BPC 8 /CS /G ID a EI';
    const form = context.register(context.flateStream(bytes, { Subtype: 'Form' }));
    const names = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`F${String(i)}`, form]));
    const resources = context.obj({ XObject: names, Pattern: names });
    document.addPage().node.set(PDFName.of('Resources'), resources);

    balanceContent(document);

    const written = context.lookup(form) as PDFRawStream;
    const text = Buffer.from(decodePDFRawStream(written).decode()).toString();
    expect(text).toBe('BI /W 1 /H 1 /BPC 8 /CS /G /F [/AHx] ID 61> EI');
  });

  it('writes contents that pages share once for all of them', async () => {
    const document = await PDFDocument.create();
    const { context } = document;
    const shared = context.register(context.flateStream('BI /W 1 /H 1 /BPC 8 /CS /G ID a EI'));
    const pages = [document.addPage(), document.addPage()];
    for (const page of pages) page.node.set(PDFName.of('Contents'), shared);

    balanceContent(document);

    const [first, second] = pages.map((page) => page.node.get(PDFName.of('Contents')));
    expect(first).toBe(second);
    expect(first).not.toBe(shared);
  });
});

describe('closing what a page leaves open', () => {
  it.each([
    ['a tiling pattern', 'Pattern', { PatternType: 1 }],
    ['a form', 'XObject', { Subtype: 'Form' }],
  ])('closes %s, keeping what its dictionary says', async (_name, key, entries) => {
    const document = await PDFDocument.create();
    const { context } = document;
    const ref = context.register(context.flateStream('q 0 0 9 9 re f', entries));
    const resources = context.obj({ [key]: { A: ref } });
    document.addPage().node.set(PDFName.of('Resources'), resources);

    balanceContent(document);

    const closed = context.lookup(ref) as PDFRawStream;
    expect(Buffer.from(decodePDFRawStream(closed).decode()).toString()).toBe('q 0 0 9 9 re f\nQ');
    expect(closed.dict.keys().map((entry) => entry.decodeText())).toEqual(
      expect.arrayContaining(Object.keys(entries)),
    );
  });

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
