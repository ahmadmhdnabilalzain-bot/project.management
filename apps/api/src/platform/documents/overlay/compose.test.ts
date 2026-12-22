import { PDFDict, PDFDocument, PDFName, PDFNull, PDFNumber, PDFStream } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  type Marker,
  overlayPdf,
  seenText,
  sourcePdf,
  type SourcePage,
} from '../../../../test/support/overlay-fixtures.js';
import { composeOverlay } from './compose.js';
import { readPageFrames } from './load.js';

const MARKERS: readonly Marker[] = [
  { text: 'ANCHOR-A', across: 0.1, down: 0.2 },
  { text: 'ANCHOR-B', across: 0.7, down: 0.85 },
];

/** Every rotation, on crop boxes that are offset, partly off the sheet, or absent. */
const PAGES: readonly SourcePage[] = [
  { size: [842, 595] },
  { size: [842, 595], rotate: 90, crop: [100, 60, 500, 400] },
  { size: [595, 842], rotate: 180, crop: [30, 200, 400, 500] },
  { size: [2384, 1684], rotate: 270, crop: [-50, 100, 2000, 1800] },
  { size: [1000, 700], rotate: -90, userUnit: 3 },
];

async function flatten(source: Uint8Array, pageNumbers: readonly number[]): Promise<Uint8Array> {
  const frames = await readPageFrames(source);
  const overlay = await overlayPdf(
    frames.filter((_, index) => pageNumbers.includes(index + 1)),
    MARKERS,
  );
  return composeOverlay({ canonical: source, overlay, pageNumbers });
}

const expectAnchors = async (pdf: Uint8Array, page: number) => {
  const seen = (await seenText(pdf)).filter((item) => item.page === page);
  for (const marker of MARKERS) {
    const found = seen.find((item) => item.text === marker.text);
    expect(found, `${marker.text} on page ${String(page)}`).toBeDefined();
    expect(found?.across).toBeCloseTo(marker.across, 3);
    expect(found?.down).toBeCloseTo(marker.down, 3);
    expect(found?.turn).toBe(0);
  }
  return seen;
};

describe('laying an overlay over a source PDF', () => {
  it('puts the anchor at the same place of the displayed page, upright, on every page', async () => {
    const source = await (await sourcePdf(PAGES)).save();
    const out = await flatten(source, [1, 2, 3, 4, 5]);
    for (let page = 1; page <= PAGES.length; page += 1) {
      const seen = await expectAnchors(out, page);
      expect(seen.map((item) => item.text)).toContain(`SOURCE${String(page)}`);
    }
  });

  it('touches only the pages it names, and keeps the source bytes unchanged', async () => {
    const source = await (await sourcePdf(PAGES)).save();
    const before = Uint8Array.from(source);
    const out = await flatten(source, [3]);
    await expectAnchors(out, 3);
    const marked = (await seenText(out)).filter((item) => item.text.startsWith('ANCHOR'));
    expect(new Set(marked.map((item) => item.page))).toEqual(new Set([3]));
    expect(source).toEqual(before);
  });

  it.each([
    ['leaves a transformation in force', '0.5 0 0 0.5 300 300 cm'],
    ['closes a state it never opened', 'Q Q 0.5 0 0 0.5 300 300 cm'],
    ['leaves a state open', 'q q 2 0 0 2 9 9 cm'],
  ])('is not moved by a page whose drawing %s', async (_name, operators) => {
    const document = await sourcePdf([{ size: [842, 595] }]);
    const page = document.getPage(0);
    const stream = document.context.register(document.context.stream(operators));
    page.node.normalizedEntries().Contents?.push(stream);
    const source = await document.save();
    await expectAnchors(await flatten(source, [1]), 1);
  });

  it('flattens a blank page', async () => {
    const document = await PDFDocument.create();
    document.addPage([842, 595]);
    await expectAnchors(await flatten(await document.save(), [1]), 1);
  });

  // Neither test renderer honours a page group, so where it ends up is checked instead.
  it('moves the colour space of a page to its drawing, away from the overlay', async () => {
    const document = await sourcePdf([{ size: [842, 595] }]);
    const group = document.context.obj({ S: 'Transparency', CS: 'DeviceGray' });
    document.getPage(0).node.set(PDFName.of('Group'), group);
    const out = await PDFDocument.load(await flatten(await document.save(), [1]));
    const page = out.getPage(0).node;
    expect(page.has(PDFName.of('Group'))).toBe(false);
    const forms = page.Resources()?.lookup(PDFName.of('XObject'), PDFDict);
    const source = forms?.lookup(PDFName.of('PmSource'), PDFStream).dict;
    expect(source?.lookup(PDFName.of('Group'), PDFDict).get(PDFName.of('CS'))).toBe(
      PDFName.of('DeviceGray'),
    );
  });

  it('does not keep the replaced drawing beside the new one', async () => {
    const document = await sourcePdf([{ size: [842, 595] }]);
    const page = document.getPage(0);
    const bulk = '0 0 m 9 9 l S '.repeat(20_000);
    page.node
      .normalizedEntries()
      .Contents?.push(document.context.register(document.context.stream(bulk)));
    const source = await document.save();
    const out = await flatten(source, [1]);
    expect(out.length).toBeLessThan(source.length / 2);
  });

  it('gives the sizes of the pages as the reader sees them', async () => {
    const source = await (await sourcePdf(PAGES)).save();
    await expect(readPageFrames(source)).resolves.toEqual([
      { width: 842, height: 595 },
      { width: 400, height: 500 },
      { width: 400, height: 500 },
      { width: 1584, height: 1950 },
      { width: 700, height: 1000 },
    ]);
  });

  it.each([
    ['a page the file does not have', [6]],
    ['page zero', [0]],
    ['the same page twice', [1, 1]],
    ['more pages than the overlay has', [1, 2]],
  ])('refuses %s', async (_name, pageNumbers) => {
    const source = await (await sourcePdf(PAGES)).save();
    const overlay = await overlayPdf([{ width: 10, height: 10 }], MARKERS);
    await expect(composeOverlay({ canonical: source, overlay, pageNumbers })).rejects.toMatchObject(
      {
        code: 'PAGE_MISMATCH',
      },
    );
  });

  /** A file of two pages whose page tree is then bent. */
  async function bent(bend: (document: PDFDocument, kid: PDFDict) => void): Promise<Uint8Array> {
    const document = await sourcePdf([{ size: [842, 595] }, { size: [842, 595] }]);
    bend(document, document.getPage(1).node);
    return document.save({ updateFieldAppearances: false });
  }

  it.each([
    // A viewer counts each of these as a page, or counts differently, where the library does not.
    [
      'a page that does not say it is one',
      (_: PDFDocument, page: PDFDict) => {
        page.delete(PDFName.of('Type'));
      },
    ],
    [
      'a page that also lists pages',
      (document: PDFDocument, page: PDFDict) => {
        page.set(PDFName.of('Kids'), document.context.obj([]));
      },
    ],
    [
      'a page whose parent is not the node that lists it',
      (document: PDFDocument, page: PDFDict) => {
        page.set(PDFName.of('Parent'), document.context.register(document.context.obj({})));
      },
    ],
    [
      'a page listed twice',
      (document: PDFDocument) => {
        const tree = document.catalog.Pages();
        tree.Kids().push(tree.Kids().get(0));
        tree.set(PDFName.of('Count'), PDFNumber.of(3));
      },
    ],
    [
      'a page count that is wrong',
      (document: PDFDocument) => {
        document.catalog.Pages().set(PDFName.of('Count'), PDFNumber.of(1));
      },
    ],
  ])('refuses %s', async (_name, bend) => {
    await expect(readPageFrames(await bent(bend))).rejects.toMatchObject({
      code: 'SOURCE_UNREADABLE',
    });
  });

  it('refuses a password-protected file', async () => {
    const document = await sourcePdf([{ size: [200, 200] }]);
    document.encrypt({ userPassword: 'open-me', ownerPassword: 'own-me' });
    const source = await document.save();
    await expect(readPageFrames(source)).rejects.toMatchObject({ code: 'SOURCE_ENCRYPTED' });
  });

  it.each([
    ['no PDF at all', () => Promise.resolve(new TextEncoder().encode('not a pdf'))],
    [
      'a file cut in half',
      async () => {
        const whole = await (await sourcePdf(PAGES)).save({ useObjectStreams: false });
        return whole.subarray(0, whole.length / 2);
      },
    ],
    [
      'a page tree that points at itself',
      async () => {
        const document = await PDFDocument.create();
        document.addPage();
        const tree = document.catalog.Pages();
        tree.Kids().push(document.context.getObjectRef(tree) ?? PDFNull);
        tree.set(PDFName.of('Count'), PDFNumber.of(2));
        return document.save({ updateFieldAppearances: false });
      },
    ],
  ])('refuses %s', async (_name, make) => {
    await expect(readPageFrames(await make())).rejects.toMatchObject({ name: 'OverlayError' });
  });
});
