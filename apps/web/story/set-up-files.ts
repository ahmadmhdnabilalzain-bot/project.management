import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';

// The files the set-up walk imports, and what it does with them on the import screen.

export const CONSULTING = 'Harbour Consultants';
export const BUILDER = 'Gulf Build';

const fixture = (name: string) =>
  fileURLToPath(
    new URL(`../../api/src/modules/project-structure/import/fixtures/${name}`, import.meta.url),
  );
/** Saved by LibreOffice Calc with a code typed as a number, as somebody not warned would. */
export const NUMBERED_WORKBOOK = fixture('libreoffice.xlsx');
/** Saved by LibreOffice Calc with the code columns as text: 001 and 1.10 stay as typed. */
export const TEXT_WORKBOOK = fixture('libreoffice-text.xlsx');
export const HEADER = 'code,parent_code,name_en,name_ar,node_type,responsible_org';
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

/** The whole import with the keyboard alone, from the chosen file to the word that it is done. */
export async function importByKeyboard(page: Page, file: ReturnType<typeof csvFile>) {
  const again = page.getByRole('button', { name: 'Import another file' });
  if (await again.isVisible()) await again.press('Enter');
  const chooser = page.getByLabel('Choose a CSV or Excel file');
  await page.getByRole('link', { name: 'Download the template' }).focus();
  await page.keyboard.press('Tab');
  await expect(chooser).toBeFocused();
  await chooser.setInputFiles(file);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Check the file' })).toBeFocused();
  await page.keyboard.press('Enter');
  // The result takes the keyboard: Tab goes on from there to the button that imports.
  const confirm = page.getByRole('button', { name: 'Import', exact: true });
  await expect(page.getByRole('region', { name: 'What the file would do' })).toBeVisible();
  await expect(page.locator(':focus')).toContainText('What the file would do');
  await page.keyboard.press('Tab');
  // The table of codes can be a stop of its own, so that the keyboard can scroll it.
  if (!(await confirm.evaluate((button) => button === document.activeElement))) {
    await expect(page.locator(':focus')).toContainText('Codes as they will be stored');
    await page.keyboard.press('Tab');
  }
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status')).toBeFocused();
}
