/** Whether anything is drawn where a box would stand on a page, asked of the renderer process. */
import { join } from 'node:path';
import { withFolder } from '../overlay/workspace.js';
import type { InkAnswer, RenderLimits, SheetBox } from './protocol.js';
import { RecogniseError } from './recognizer.js';
import { askRenderer } from './renderer.js';

/** A person waits for this answer; a hairline still darkens its pixels at this resolution. */
const DEFAULT_PROBE_LIMITS: RenderLimits = {
  timeoutMs: 20_000,
  maxMemoryBytes: 512 * 1024 * 1024,
  dpi: 96,
  maxPixels: 12_000_000,
};

export type InkProbe = (
  source: Uint8Array,
  pageNo: number,
  box: SheetBox,
  signal?: AbortSignal,
) => Promise<InkAnswer>;

export function createInkProbe({
  limits = DEFAULT_PROBE_LIMITS,
  entry = new URL('./render-child.js', import.meta.url),
}: { readonly limits?: RenderLimits; readonly entry?: URL } = {}): InkProbe {
  return (source, pageNo, inkIn, caller) =>
    withFolder(async (folder) => {
      const deadline = AbortSignal.timeout(limits.timeoutMs);
      const stop = caller === undefined ? deadline : AbortSignal.any([caller, deadline]);
      caller?.throwIfAborted();
      const response = await askRenderer(
        { ...limits, source, pageNo, inkIn, target: join(folder, 'unused') },
        entry,
        stop,
      );
      caller?.throwIfAborted();
      if (!response.ok) {
        throw new RecogniseError(deadline.aborted ? 'TIME_LIMIT' : response.code);
      }
      if (response.ink === undefined) throw new RecogniseError('FAILED');
      return response.ink;
    });
}
