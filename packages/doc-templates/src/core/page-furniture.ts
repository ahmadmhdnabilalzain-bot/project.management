/**
 * The running footer of a document, as CSS page margin boxes: the footer is drawn in the
 * page's own context, so it uses the bundled fonts and needs no second HTML file.
 */
import { FONT_STACK } from './fonts.js';
import type { RunningFooter } from './types.js';

const ARABIC_INDIC_ZERO = 0x660;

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

/** The footer of one page as it reads, to look for in the finished file. */
export function footerText(footer: RunningFooter, page: number, pages: number): string {
  const count = (value: number): string =>
    footer.digits === 'arab'
      ? String(value).replace(/[0-9]/g, (digit) =>
          String.fromCharCode(ARABIC_INDIC_ZERO + Number(digit)),
        )
      : String(value);
  return `${footer.reference} ${footer.pageLabel} ${count(page)} ${footer.ofLabel} ${count(pages)}`;
}

export function pageFurnitureCss(footer: RunningFooter): string {
  const { locale, digits, reference, pageLabel, ofLabel } = footer;
  // The reference sits at the start edge of the page and the page number at the end edge.
  const [start, end] = locale === 'ar' ? ['right', 'left'] : ['left', 'right'];
  const style = digits === 'arab' ? ', arabic-indic' : '';
  const text = `font-family:${FONT_STACK};font-size:7pt;color:#5b6875`;
  return `@page{
@bottom-${start}{content:${cssString(reference)};direction:ltr;${text}}
@bottom-${end}{content:${cssString(`${pageLabel} `)} counter(page${style}) ${cssString(` ${ofLabel} `)} counter(pages${style});direction:${locale === 'ar' ? 'rtl' : 'ltr'};${text}}
}`;
}
