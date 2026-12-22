/** What any renderer refuses before it starts: the real adapter and the fake share it. */
import { DOCUMENT_GENERATION_ERROR_CODES as CODES } from '@pm/contracts';
import type { RenderRequest } from './document-renderer.js';
import { DocumentRenderError, tooLarge } from './errors.js';
import type { RenderLimits } from './limits.js';

const CORRELATION_ID = /^[A-Za-z0-9_-]{1,100}$/;

/** Only such an id is safe to send as a header, to quote in a message or to log. */
export const isCorrelationId = (value: string): boolean => CORRELATION_ID.test(value);

export function assertAdmissible(
  { bundle, correlationId, signal }: RenderRequest,
  { maxInputBytes, maxPages }: RenderLimits,
): void {
  if (!isCorrelationId(correlationId)) {
    throw new DocumentRenderError(CODES.docgenInputInvalid, 'Invalid correlation id');
  }
  const bytes = bundle.assets.reduce(
    (total, asset) => total + asset.bytes.byteLength,
    Buffer.byteLength(bundle.indexHtml),
  );
  if (bytes > maxInputBytes) {
    throw tooLarge(`Template bundle is larger than ${maxInputBytes} bytes`);
  }
  if (bundle.estimatedPages > maxPages) {
    throw tooLarge(
      `Document would be about ${bundle.estimatedPages} pages, more than the limit of ${maxPages}. Issue it in parts`,
    );
  }
  if (signal?.aborted) {
    throw new DocumentRenderError(
      CODES.docgenCancelled,
      `Render cancelled (trace ${correlationId})`,
    );
  }
}
