/**
 * The example drawings of the demo project: real A1 vector PDFs in `apps/api/demo-files/drawings`,
 * made by `scripts/demo_drawings`. The demo seed puts them behind its drawing revisions and
 * shop-drawing submittals. Every company and the project on them are invented.
 */
import { readFileSync } from 'node:fs';
import { z } from 'zod';

const DIRECTORY = new URL('../../../demo-files/drawings/', import.meta.url);

const sheetSchema = z.strictObject({
  file: z.string().regex(/^[A-Z0-9-]+\.pdf$/),
  cad: z.string().regex(/^[A-Z0-9-]+\.dxf$/),
  number: z.string(),
  revision: z.string(),
  title: z.string(),
  /** Ids of the drawing revisions of docs/design/demo-seed/03 that this file is. */
  documents: z.array(z.string()),
  /** Id of the seed's submittal that carries this file. */
  submittal: z.string().nullable(),
});

export type DemoSheet = Readonly<z.infer<typeof sheetSchema>>;

export function demoSheets(): readonly DemoSheet[] {
  const manifest = readFileSync(new URL('manifest.json', DIRECTORY), 'utf8');
  return z.array(sheetSchema).parse(JSON.parse(manifest));
}

export function readDemoSheet(sheet: DemoSheet): Buffer {
  return readFileSync(new URL(sheet.file, DIRECTORY));
}

/** The sheet of the `index`th revision (from 0, oldest first) of a seeded drawing. */
export function demoDrawingSheet(number: string, index: number): DemoSheet {
  const sheet = demoSheets()
    .filter((entry) => entry.number === number && entry.documents.length > 0)
    .sort((a, b) => a.revision.localeCompare(b.revision))[index];
  if (sheet === undefined) {
    throw new Error(`Demo sheets: no file for revision ${String(index + 1)} of ${number}`);
  }
  return sheet;
}

export function demoSubmittalSheet(submittal: string): DemoSheet | undefined {
  return demoSheets().find((entry) => entry.submittal === submittal);
}
