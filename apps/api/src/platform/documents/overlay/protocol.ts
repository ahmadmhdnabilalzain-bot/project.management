/** What the compositor process is asked and what it answers. */
import type { ComposeJob } from './compose.js';
import type { OverlayErrorCode } from './errors.js';
import type { Size } from './placement.js';

export type OverlayRequest = { readonly maxMemoryBytes: number } & (
  | { readonly kind: 'frames'; readonly source: Uint8Array }
  | { readonly kind: 'compose'; readonly job: ComposeJob }
);

export type OverlayResponse =
  | { readonly ok: true; readonly value: Size[] | Uint8Array }
  /** `causeName` only: a library's message can quote the file it was reading. */
  | { readonly ok: false; readonly code: OverlayErrorCode; readonly causeName: string };
