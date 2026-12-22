/**
 * The one way the platform turns a template bundle into a PDF (ADR-0017 D1). Modules depend on
 * this port, never on a renderer, a PDF tool or a font file.
 */
import type { RenderBundle } from '@pm/doc-templates';

export interface RenderRequest {
  readonly bundle: RenderBundle;
  /** Written into the file as its creation date, so the renderer's clock never is. */
  readonly createdAt: Date;
  /** Ties the renderer's log lines to the job's. Letters, digits and `-_` only. */
  readonly correlationId: string;
  readonly signal?: AbortSignal;
}

export interface RenderedDocument {
  readonly pdf: Uint8Array;
  /** SHA-256 of `pdf`, lower-case hex: the evidence value of the stored file. */
  readonly sha256: string;
  readonly pageCount: number;
  readonly profile: RenderBundle['archivalProfile'];
  readonly rendererVersion: string;
}

export abstract class DocumentRenderer {
  /** @throws {DocumentRenderError} */
  abstract render(request: RenderRequest): Promise<RenderedDocument>;
}
