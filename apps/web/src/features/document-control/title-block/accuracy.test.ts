// @vitest-environment node
/** How many values are read right from the demo sheets, whose values are known. */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import truth from './demo-sheets.truth.json';
import { FIELDS, findTitleBlock, paperName, type Found } from '@pm/contracts/title-block';
import { readDxf } from './read-dxf';
import { readPdf } from './read-pdf';

const folder = fileURLToPath(new URL('../../../../../api/demo-files/drawings/', import.meta.url));
const sheets = Object.entries(truth as Record<string, Required<Found>>);

/** Every value that differs from the sheet's own, by sheet and field. */
function differences(name: string, found: Found, expected: Required<Found>): string[] {
  return FIELDS.filter((field) => found[field] !== expected[field]).map(
    (field) => `${name} ${field}: ${String(found[field])}`,
  );
}

describe('the title blocks of the demo sheets', () => {
  it('are read right from all the DXF files', async () => {
    const wrong: string[] = [];
    for (const [name, expected] of sheets) {
      const sheet = readDxf(await readFile(`${folder}${name}.dxf`, 'utf8'));
      wrong.push(...differences(name, findTitleBlock(sheet.words), expected));
      expect(sheet.paperMm && paperName(...sheet.paperMm)).toBe('A1');
    }

    expect(sheets).toHaveLength(45);
    expect(wrong).toEqual([]);
  });

  it('are read right from all the PDF files', async () => {
    const wrong: string[] = [];
    for (const [name, expected] of sheets) {
      const data = new Uint8Array(await readFile(`${folder}${name}.pdf`));
      const document = await getDocument({ data }).promise;
      const sheet = await readPdf(document);
      wrong.push(...differences(name, findTitleBlock(sheet.words), expected));
      expect(paperName(...sheet.paperMm)).toBe('A1');
      await document.loadingTask.destroy();
    }

    expect(wrong).toEqual([]);
  }, 120_000);
});
