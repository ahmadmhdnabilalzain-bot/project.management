/** Builds a minimal real .xlsx for the tests. Strings are shared, numbers are stored values. */
import { strToU8, zipSync } from 'fflate';

const escape = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function workbook(rows: readonly (readonly (string | number | null)[])[]): Uint8Array {
  const strings: string[] = [];
  const data = rows
    .map((cells, r) => {
      const xml = cells
        .map((cell, c) => {
          if (cell === null) return '';
          const ref = `${String.fromCharCode(65 + c)}${String(r + 1)}`;
          if (typeof cell === 'number') return `<c r="${ref}"><v>${String(cell)}</v></c>`;
          strings.push(cell);
          return `<c r="${ref}" t="s"><v>${String(strings.length - 1)}</v></c>`;
        })
        .join('');
      return `<row r="${String(r + 1)}">${xml}</row>`;
    })
    .join('');
  return zipSync({
    'xl/workbook.xml': strToU8(
      '<workbook xmlns:r="r"><sheets><sheet name="a" r:id="rId1"/></sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    ),
    'xl/sharedStrings.xml': strToU8(
      `<sst>${strings.map((s) => `<si><t>${escape(s)}</t></si>`).join('')}</sst>`,
    ),
    'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>${data}</sheetData></worksheet>`),
  });
}
