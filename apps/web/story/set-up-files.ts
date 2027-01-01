import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';

// The files the set-up walk imports, and what it does with them on the import screen.

export const CONSULTING = 'Harbour Consultants';
export const BUILDER = 'Gulf Build';

/** A workbook saved by LibreOffice Calc, as a client's spreadsheet program would save one. */
export const WORKBOOK = fileURLToPath(
  new URL(
    '../../api/src/modules/project-structure/import/fixtures/libreoffice.xlsx',
    import.meta.url,
  ),
);
const HEADER = 'code,parent_code,name_en,name_ar,node_type,responsible_org';
/** Three new entries; two of them are the contractor's. */
export const WORKS = [
  HEADER,
  'Z1,,Zone one,المنطقة الأولى,zone,',
  `MEP,,Services,الخدمات,package,${BUILDER}`,
  `DUCT,MEP,Ducting,مجاري الهواء,activity,${BUILDER}`,
].join('\r\n');
/** A company nobody appointed, and a consultant given work. */
export const WRONG = [
  HEADER,
  'HVAC,,Air,,package,Nobody Ltd',
  `LIFT,,Lifts,,package,${CONSULTING}`,
].join('\r\n');

export const csvFile = (name: string, text: string) => ({
  name,
  mimeType: 'text/csv',
  buffer: Buffer.from(text, 'utf8'),
});

/** Chooses a file on the import screen and asks what it would do. */
export async function check(page: Page, file: string | ReturnType<typeof csvFile>) {
  const again = page.getByRole('button', { name: 'Import another file' });
  if (await again.isVisible()) await again.click();
  await page.getByLabel('Choose a CSV or Excel file').setInputFiles(file);
  await page.getByRole('button', { name: 'Check the file' }).click();
}

export const countOf = (page: Page, term: string) =>
  page.getByRole('term').filter({ hasText: term }).locator('xpath=following-sibling::dd[1]');
