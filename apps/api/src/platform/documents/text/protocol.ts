/** What the text process is asked and what it answers. */
export interface TextLimits {
  readonly timeoutMs: number;
  /** Resident memory of the whole process, the runtime included. */
  readonly maxMemoryBytes: number;
  readonly maxSourceBytes: number;
  /** ADR-0016 section 4: pages read of one file, and characters kept of one page. */
  readonly maxPages: number;
  readonly maxPageChars: number;
  /** Characters kept of the whole file: the caller's process holds them. */
  readonly maxTotalChars: number;
  /** What the parts of an Office file may unpack to. */
  readonly maxUnpackedBytes: number;
}

/** What the file is, as its content type says. */
export type TextSourceType = 'pdf' | 'docx' | 'xlsx';

export interface PageText {
  /** 1 for the first page. */
  readonly pageNo: number;
  readonly text: string;
}

export interface DocumentText {
  readonly pageCount: number;
  /** Only the pages that hold text: a scan without a text layer has none. */
  readonly pages: readonly PageText[];
  /** Something was left out for a limit. */
  readonly truncated: boolean;
}

export type TextReadErrorCode =
  | 'SOURCE_TOO_LARGE'
  | 'UNREADABLE'
  | 'ENCRYPTED'
  | 'TIME_LIMIT'
  | 'MEMORY_LIMIT'
  | 'INTERRUPTED'
  | 'FAILED';

export type TextRequest = TextLimits & {
  readonly source: Uint8Array;
  readonly type: TextSourceType;
};

export type TextResponse =
  | { readonly ok: true; readonly value: DocumentText }
  /** A code only: a library's message can quote the file it was reading. */
  | { readonly ok: false; readonly code: TextReadErrorCode };
