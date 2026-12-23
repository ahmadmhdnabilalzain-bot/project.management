import { existsSync, readFileSync } from 'node:fs';
import { PDFDict, PDFDocument, PDFName, type PDFRef } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  demoDrawingSheet,
  demoSheets,
  demoSubmittalSheet,
  readDemoSheet,
} from '../../src/modules/document-control/demo-sheets.js';
import { DEMO_DRAWINGS } from '../../src/modules/document-control/register/demo-drawings.js';
import { DEMO_SUBMITTALS } from '../../src/modules/document-control/submittals/demo-submittals.js';
import {
  createOverlayCompositor,
  type OverlayCompositor,
} from '../../src/platform/documents/overlay/sandbox.js';
import { buildCompositor } from '../support/overlay-build.js';

interface Titled {
  id: string;
  number: string;
  title: string;
  revision: string | number;
  kind: string;
  status: string;
  register_only?: boolean;
  sheet?: string | null;
}

const seed = parse(
  readFileSync(
    new URL('../../../../docs/design/demo-seed/03-documents-submittals-rfis.yaml', import.meta.url),
    'utf8',
  ),
) as { documents: Titled[]; submittals: Titled[] };
const sheets = demoSheets();
/** ISO A1 landscape in points. */
const A1 = [2383.94, 1683.78];

let compositor: OverlayCompositor;
beforeAll(async () => {
  compositor = createOverlayCompositor({ entry: await buildCompositor('demo-sheets') });
});

async function textOf(bytes: Buffer): Promise<string> {
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false });
  const document = await task.promise;
  const content = await (await document.getPage(1)).getTextContent();
  await task.destroy();
  return content.items.map((item) => ('str' in item ? item.str : '')).join('\n');
}

/** The names of the fonts the file uses but does not carry. */
function missingFonts(document: PDFDocument): string[] {
  const missing: string[] = [];
  for (const [, object] of document.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict) || String(object.get(PDFName.of('Type'))) !== '/Font')
      continue;
    const descriptor = object.get(PDFName.of('FontDescriptor')) as PDFRef | undefined;
    const embedded =
      descriptor !== undefined &&
      document.context.lookup(descriptor, PDFDict).has(PDFName.of('FontFile2'));
    if (!embedded) missing.push(String(object.get(PDFName.of('BaseFont'))));
  }
  return missing;
}

describe('the demo sheets and the seed', () => {
  it('have one file for every drawing revision, under its number, title and revision', () => {
    for (const drawing of seed.documents.filter(({ kind }) => kind === 'drawing')) {
      const found = sheets.filter((sheet) => sheet.documents.includes(drawing.id));
      // A superseded revision of the showcase register is a line without a file.
      const expected =
        drawing.sheet === null
          ? []
          : [{ number: drawing.number, title: drawing.title, revision: drawing.revision }];
      if (drawing.sheet === null) expect(drawing.status, drawing.id).toBe('archived');
      expect(
        found.map(({ number, title, revision }) => ({ number, title, revision })),
        drawing.id,
      ).toEqual(expected);
    }
    const known = new Set(seed.documents.map(({ id }) => id));
    expect(sheets.flatMap((sheet) => sheet.documents).filter((id) => !known.has(id))).toEqual([]);
  });

  it('name the file of each showcase record that has one', () => {
    const files = new Set(sheets.map(({ file }) => file));
    const named = [...seed.documents, ...seed.submittals].flatMap(({ sheet }) =>
      typeof sheet === 'string' ? [`${sheet}.pdf`] : [],
    );

    expect(named.filter((file) => !files.has(file))).toEqual([]);
  });

  it('give the register seed a file for each revision it makes, oldest first', () => {
    for (const drawing of DEMO_DRAWINGS) {
      const files = drawing.revisions.map((_, index) => demoDrawingSheet(drawing.number, index));
      expect(files.map(({ title }) => title)).toEqual(drawing.revisions.map(() => drawing.titleEn));
    }
  });

  it('put a file behind every shop-drawing submittal, at its title and revision', () => {
    for (const demo of DEMO_SUBMITTALS.filter(({ kind }) => kind === 'shop_drawing')) {
      const record = seed.submittals.find(({ id }) => id === demo.key);
      const sheet = demoSubmittalSheet(demo.key);
      // A submittal counts its revisions from 0, a drawing letters them from A.
      expect(sheet, demo.key).toMatchObject({
        title: record?.title,
        revision: 'ABCDE'[Number(record?.revision)],
      });
    }
  });
});

describe.each(sheets)('$file', (sheet) => {
  it('is one A1 page that says its number and revision, with every font inside', async () => {
    const bytes = readDemoSheet(sheet);
    const document = await PDFDocument.load(bytes, { updateMetadata: false });

    expect(document.getPageCount()).toBe(1);
    const { width, height } = document.getPage(0).getSize();
    expect([width, height].map((side) => Math.round(side))).toEqual(A1.map(Math.round));
    expect(document.getTitle()).toBe(`${sheet.number} rev ${sheet.revision} - ${sheet.title}`);
    expect(missingFonts(document)).toEqual([]);
    const words = await textOf(bytes);
    expect(words).toContain(sheet.number);
    expect(words).toContain('Fictional project. Not for construction.');
    expect(existsSync(new URL(`../../demo-files/drawings/${sheet.cad}`, import.meta.url))).toBe(
      true,
    );
  });

  it('is accepted by the canonical copy', async () => {
    const { canonical } = await compositor.canonicalize(readDemoSheet(sheet));

    expect((await PDFDocument.load(canonical)).getPageCount()).toBe(1);
  });
});
