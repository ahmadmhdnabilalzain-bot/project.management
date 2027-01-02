/** What the page renderer process is asked and what it answers. */
export interface RenderLimits {
  readonly timeoutMs: number;
  /** Resident memory of the whole process, the runtime included. */
  readonly maxMemoryBytes: number;
  /** A page is drawn at this many dots per inch, or less if that would pass `maxPixels`. */
  readonly dpi: number;
  readonly maxPixels: number;
}

export type RenderRequest = RenderLimits & {
  readonly source: Uint8Array;
  /** 1 for the first page. */
  readonly pageNo: number;
  /** Where the picture is written (PNG). */
  readonly target: string;
  /** Ask whether anything is drawn in this box instead; no picture is then written. */
  readonly inkIn?: SheetBox;
};

/**
 * A box on a page as the reader sees it: its top left corner as fractions of the page, its size in
 * points, so that it prints the same on every sheet.
 */
export interface SheetBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type InkAnswer =
  /** The page does not exist, or the box leaves it. */
  | { readonly found: 'outside' }
  | {
      readonly found: 'clear' | 'marked';
      /** The page as the reader sees it, in points. */
      readonly page: { readonly width: number; readonly height: number };
    };

export type RecogniseErrorCode =
  | 'UNREADABLE'
  | 'ENCRYPTED'
  | 'SOURCE_TOO_LARGE'
  | 'TIME_LIMIT'
  | 'MEMORY_LIMIT'
  | 'INTERRUPTED'
  | 'FAILED';

/** A code only: a library's message can quote the file it was reading. */
export type RenderResponse =
  | { readonly ok: true; readonly ink?: InkAnswer }
  | { readonly ok: false; readonly code: RecogniseErrorCode };
