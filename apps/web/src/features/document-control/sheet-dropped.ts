/**
 * The library leaves things out of a page without telling its caller. It only warns, in words that
 * change between releases. So the rule is this way round: every warning means the sheet may be
 * incomplete, except those listed below. An unknown or reworded warning then shows a note too many,
 * never one too few. Tests draw damaged files with the real library.
 *
 * Some losses raise no warning at all, so no rule about warnings can see them: damage inside the
 * data of a fax-coded (JBIG2) picture, a compressed page stream that is cut short, a second content
 * stream that is missing, and an annotation whose appearance is missing. Checking the file when it
 * is uploaded, on the server, is the place to find these.
 */
/**
 * How the library says that it converts colours itself: a profile did not load or cannot be read,
 * or the security policy does not let its colour engine (WebAssembly) start.
 */
const COLOUR_FALLBACKS = ['CMYK fallback:', 'ICCBased color space'];

const HARMLESS: readonly { readonly starts: string; readonly because: string }[] = [
  ...COLOUR_FALLBACKS.map((starts) => ({
    starts,
    because: 'everything is drawn; only the colours are approximate',
  })),
  {
    starts: '#getWasmInstance:',
    because: 'the JavaScript decoder is loaded instead, and its own failure warns',
  },
  {
    starts: 'PDFImage - using the Width/Height of',
    because: 'the picture is drawn, at the size its data or its parent gives',
  },
  { starts: 'TT: ', because: 'font hinting only: the letters are drawn from their outlines' },
  { starts: 'Unable to read document outline', because: 'bookmarks are not part of a page' },
  { starts: 'Unable to read page labels', because: 'page labels are not part of a page' },
  { starts: 'Unable to read permissions', because: 'permissions are not part of a page' },
  { starts: 'Unable to read mark info', because: 'tagging for screen readers draws nothing' },
  { starts: 'Bad value, for key', because: 'document information is not part of a page' },
];

/** `decoder-not-loaded` can pass: the file is good, so trying again is worth offering. */
export type SheetProblem = 'omitted' | 'decoder-not-loaded';

/** Sent by our worker beside the library's own messages, which ignore it. */
export const LIBRARY_WARNING = 'pm:library-warning';
/** How the library starts every warning of its own. */
export const WARNING_PREFIX = 'Warning: ';

const textOf = (warning: string): string =>
  warning.startsWith(WARNING_PREFIX) ? warning.slice(WARNING_PREFIX.length) : warning;

export function problemOf(warning: string): SheetProblem | undefined {
  const text = textOf(warning);
  if (HARMLESS.some(({ starts }) => text.startsWith(starts))) return undefined;
  return text.startsWith('#getJsInstance:') ? 'decoder-not-loaded' : 'omitted';
}

/** Nothing is missing, but the colours are not the profile's: worth one line in the log. */
export const isColourFallback = (warning: string): boolean =>
  COLOUR_FALLBACKS.some((starts) => textOf(warning).startsWith(starts));

/**
 * What may be logged of a warning: the library's own words up to the first thing it quotes from
 * the file (a name, a number, a reason).
 */
export function warningKind(warning: string): string {
  const [words = ''] = textOf(warning).split(/[:"(\d]/);
  return words
    .replace(/^(Couldn't find|Skipping) .*/, '$1')
    .trim()
    .slice(0, 60);
}

/** The message our worker sends, or undefined for one of the library's own. */
export function reportedWarning(message: unknown): string | undefined {
  if (typeof message !== 'object' || message === null) return undefined;
  const { type, warning } = message as { type?: unknown; warning?: unknown };
  return type === LIBRARY_WARNING && typeof warning === 'string' ? warning : undefined;
}
