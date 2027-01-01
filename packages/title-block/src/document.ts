/**
 * Reads the pages of an opened PDF within limits (docs/design/title-block-reader.md, section 4).
 * The document is described by the little of pdf.js that is used, so that the package depends on no
 * build of it; the caller opens the file, in a worker and with its own limits on size. Only text is
 * asked for: nothing of the file runs.
 */
import { readPage } from './read.js';
import type { PageResult, PageText, TextPiece } from './types.js';

export const LIMITS = {
  pages: 200,
  piecesPerPage: 20_000,
  charactersPerPage: 200_000,
  milliseconds: 20_000,
} as const;
export type Limits = { readonly [K in keyof typeof LIMITS]: number };

interface ViewportLike {
  readonly width: number;
  readonly height: number;
  /** Maps the page's own coordinates to what is seen, with its rotation. */
  readonly transform: readonly number[];
}

interface ItemLike {
  readonly str?: string;
  readonly transform?: readonly number[];
  readonly width?: number;
  readonly height?: number;
}

interface PageLike {
  getViewport(options: { scale: number }): ViewportLike;
  streamTextContent(): ReadableStream<{ readonly items: readonly ItemLike[] }>;
}

export interface PdfDocumentLike {
  readonly numPages: number;
  getPage(page: number): Promise<PageLike>;
}

const multiply = (m: readonly number[], n: readonly number[]): number[] => {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = m;
  const [g = 0, h = 0, i = 0, j = 0, k = 0, l = 0] = n;
  return [
    a * g + c * h,
    b * g + d * h,
    a * i + c * j,
    b * i + d * j,
    a * k + c * l + e,
    b * k + d * l + f,
  ];
};

/** `null` for text that does not read level on the page as it is seen: a title block is level. */
function piece(item: ItemLike, view: ViewportLike): TextPiece | null {
  const { str, transform, width = 0, height = 0 } = item;
  if (!str?.trim() || !transform) return null;
  const [a = 0, b = 0, , , x = 0, y = 0] = multiply(view.transform, transform);
  const size = Math.hypot(a, b);
  if (size === 0 || a <= 0 || Math.abs(b) > size * 0.05) return null;
  const tall = height > 0 ? height : size;
  const box = {
    x: x / view.width,
    y: (y - tall) / view.height,
    width: width / view.width,
    height: tall / view.height,
  };
  return Object.values(box).every(Number.isFinite) ? { text: str, box } : null;
}

type Text = PageText | 'no_text' | 'too_much_text' | 'out_of_time';

/** Collects the pieces of one page; `false` once the page has more text than the limits. */
function collector(view: ViewportLike, limits: Limits) {
  const pieces: TextPiece[] = [];
  let count = 0;
  let characters = 0;
  const add = (items: readonly ItemLike[]): boolean =>
    items.every((item) => {
      count += 1;
      characters += item.str?.length ?? 0;
      if (count > limits.piecesPerPage || characters > limits.charactersPerPage) return false;
      const read = piece(item, view);
      if (read) pieces.push(read);
      return true;
    });
  return { pieces, add };
}

async function textOf(page: PageLike, limits: Limits, deadline: number): Promise<Text> {
  const view = page.getViewport({ scale: 1 });
  const reader = page.streamTextContent().getReader();
  const { pieces, add } = collector(view, limits);
  try {
    for (;;) {
      const chunk = await within(reader.read(), deadline);
      if (chunk === undefined) return 'out_of_time';
      if (chunk.done) break;
      if (!add(chunk.value.items)) return 'too_much_text';
    }
  } finally {
    // Not waited for: a stream that is stuck must not hold the caller.
    void reader.cancel().catch(() => undefined);
  }
  return pieces.length === 0 ? 'no_text' : { aspect: view.width / view.height, pieces };
}

/** `undefined` once the deadline has passed. */
async function within<T>(work: Promise<T>, deadline: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(resolve, Math.max(deadline - Date.now(), 0), undefined);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

async function readOne(
  document: PdfDocumentLike,
  number: number,
  limits: Limits,
  deadline: number,
): Promise<PageResult> {
  if (number > limits.pages) return { page: number, notRead: 'page_limit' };
  if (Date.now() >= deadline) return { page: number, notRead: 'out_of_time' };
  try {
    const page = await within(document.getPage(number), deadline);
    const text = page === undefined ? 'out_of_time' : await textOf(page, limits, deadline);
    return typeof text === 'string'
      ? { page: number, notRead: text }
      : { page: number, fields: readPage(text) };
  } catch {
    // A broken page says so and the others are still read.
    return { page: number, notRead: 'unreadable' };
  }
}

/** One result for each page, in order; a file of very many pages is answered up to one past. */
export async function readDocument(
  document: PdfDocumentLike,
  limits: Partial<Limits> = {},
): Promise<PageResult[]> {
  const all: Limits = { ...LIMITS, ...limits };
  const deadline = Date.now() + all.milliseconds;
  const results: PageResult[] = [];
  for (let page = 1; page <= Math.min(document.numPages, all.pages + 1); page += 1) {
    results.push(await readOne(document, page, all, deadline));
  }
  return results;
}
