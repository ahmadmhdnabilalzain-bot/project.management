/**
 * The fake other modules test against: records every request, answers with a small stand-in
 * file, and can be told to fail. It renders nothing, so it proves nothing about a template.
 */
import { createHash } from 'node:crypto';
import {
  DocumentRenderer,
  type RenderedDocument,
  type RenderRequest,
} from './document-renderer.js';
import type { DocumentRenderError } from './errors.js';

export class InMemoryDocumentRenderer extends DocumentRenderer {
  readonly requests: RenderRequest[] = [];
  private failure: DocumentRenderError | undefined;

  failNextWith(error: DocumentRenderError): void {
    this.failure = error;
  }

  render(request: RenderRequest): Promise<RenderedDocument> {
    this.requests.push(request);
    const { failure } = this;
    this.failure = undefined;
    if (failure) return Promise.reject(failure);
    const { bundle } = request;
    const pdf = Buffer.from(
      `%PDF-1.7\n% fake ${bundle.template.id} v${bundle.template.version} ${bundle.locale}\n` +
        `% ${createHash('sha256').update(bundle.indexHtml).digest('hex')}\n%%EOF\n`,
    );
    return Promise.resolve({
      pdf,
      sha256: createHash('sha256').update(pdf).digest('hex'),
      pageCount: 1,
      profile: bundle.archivalProfile,
      rendererVersion: 'in-memory',
    });
  }
}
