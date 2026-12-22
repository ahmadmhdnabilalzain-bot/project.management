/** What the compositor process is asked and what it answers. */
import type { ComposeJob } from './compose.js';
import type { OverlayErrorCode } from './errors.js';
import type { Size } from './placement.js';

export type OverlayWork =
  | { readonly kind: 'flatten'; readonly rewritten: Uint8Array }
  | { readonly kind: 'frames'; readonly source: Uint8Array }
  | { readonly kind: 'compose'; readonly job: ComposeJob };

export type OverlayRequest = OverlayWork & {
  readonly maxMemoryBytes: number;
  readonly timeoutMs: number;
};

export type OverlayResponse =
  | { readonly ok: true; readonly value: Size[] | Uint8Array }
  /** `causeName` only: a library's message can quote the file it was reading. */
  | { readonly ok: false; readonly code: OverlayErrorCode; readonly causeName: string };
