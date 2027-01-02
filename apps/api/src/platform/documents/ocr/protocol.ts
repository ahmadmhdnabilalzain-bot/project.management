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
  { readonly ok: true } | { readonly ok: false; readonly code: RecogniseErrorCode };
