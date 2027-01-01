/**
 * The words of each sheet of a PDF, where they stand (design 02, dependency D-9). Read only: a
 * check never holds the means to change a file.
 */
import { MAX_WORDS, wordsOfItems } from '@pm/contracts/title-block';
import { getDocumentProxy } from 'unpdf';
import type { Sheet } from './domain/checks.js';

/** Larger or longer files are not read here: they are said to be not checkable. */
export const MAX_CHECKED_BYTES = 25 * 1024 * 1024;
export const MAX_CHECKED_PAGES = 30;

/** What the reader says of a file that is damaged or locked. Anything else is a fault of ours. */
const FILE_FAULTS = ['InvalidPDFException', 'PasswordException'];
function unreadableFile(error: unknown): null {
  if (error instanceof Error && FILE_FAULTS.includes(error.name)) return null;
  throw error;
}

/** No sheets for a file that cannot be read or is too long: every text check then stands aside. */
export async function sheetsOf(pdf: Uint8Array): Promise<readonly Sheet[]> {
  const document = await getDocumentProxy(Uint8Array.from(pdf)).catch(unreadableFile);
  if (document === null) return [];
  try {
    if (document.numPages > MAX_CHECKED_PAGES) return [];
    const sheets: Sheet[] = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const view = page.getViewport({ scale: 1 });
      const { items } = await page.getTextContent();
      sheets.push({
        words: wordsOfItems(items, view, MAX_WORDS),
        width: view.width,
        height: view.height,
      });
    }
    return sheets;
  } finally {
    await document.loadingTask.destroy();
  }
}
