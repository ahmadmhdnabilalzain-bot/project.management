/** What the compositor process is asked and what it answers. */
import type { ComposeJob } from './compose.js';
import type { OverlayErrorCode } from './errors.js';
import type { Canonical } from './flatten.js';
import type { Size } from './placement.js';
import type { PrintCopy, PrintJob } from './print-copy.js';
import type { RawSheet } from './sheet-words.js';

export type OverlayWork =
  /** The file that qpdf wrote; the process may read it and nothing else. */
  | {
      readonly kind: 'flatten';
      readonly rewritten: string;
      readonly upload: string;
      readonly xref: string;
    }
  | { readonly kind: 'frames'; readonly source: Uint8Array }
  | { readonly kind: 'compose'; readonly job: ComposeJob }
  | { readonly kind: 'print'; readonly job: PrintJob }
  | { readonly kind: 'words'; readonly source: Uint8Array; readonly maxPages: number };

export type OverlayRequest = OverlayWork & {
  readonly maxMemoryBytes: number;
  readonly maxOutputBytes: number;
  readonly timeoutMs: number;
};

export type OverlayValue = Size[] | Uint8Array | Canonical | PrintCopy | RawSheet[];

export type OverlayResponse =
  | { readonly ok: true; readonly value: OverlayValue }
  /**
   * `causeName` and `detail` only: a library's message can quote the file it was reading.
   * `detail` is written by us.
   */
  | {
      readonly ok: false;
      readonly code: OverlayErrorCode;
      readonly causeName: string;
      readonly detail?: string;
    };
