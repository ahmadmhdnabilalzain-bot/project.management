/**
 * The running footer of a document, as CSS page margin boxes: the footer is drawn in the
 * page's own context, so it uses the bundled fonts and needs no second HTML file.
 */
import { FONT_STACK } from './fonts.js';
import type { DocumentDigits, DocumentLocale } from './types.js';

export interface PageFurniture {
  readonly locale: DocumentLocale;
  readonly digits: DocumentDigits;
  /** Identifiers of the document, drawn left to right. */
  readonly reference: string;
  /** The words around the page numbers: "Page 1 of 3". */
  readonly pageLabel: string;
  readonly ofLabel: string;
}

/**
 * A quoted CSS string that no input can end early: everything but ASCII letters, digits and
 * spaces is written as a hexadecimal escape, so neither a quote nor `</style>` survives.
 */
export function cssString(value: string): string {
  const escaped = Array.from(value, (char) =>
    /[A-Za-z0-9 ]/.test(char) ? char : `\\${char.codePointAt(0)?.toString(16)} `,
  );
  return `"${escaped.join('')}"`;
}

export function pageFurnitureCss(furniture: PageFurniture): string {
  const { locale, digits, reference, pageLabel, ofLabel } = furniture;
  // The reference sits at the start edge of the page and the page number at the end edge.
  const [start, end] = locale === 'ar' ? ['right', 'left'] : ['left', 'right'];
  const style = digits === 'arab' ? ', arabic-indic' : '';
  const text = `font-family:${FONT_STACK};font-size:7.5px;color:#5b6875`;
  return `@page{
@bottom-${start}{content:${cssString(reference)};direction:ltr;${text}}
@bottom-${end}{content:${cssString(`${pageLabel} `)} counter(page${style}) ${cssString(` ${ofLabel} `)} counter(pages${style});direction:${locale === 'ar' ? 'rtl' : 'ltr'};${text}}
}`;
}
