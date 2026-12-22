import { DOCUMENT_GENERATION_ERROR_CODES, type DocumentGenerationErrorCode } from '@pm/contracts';

export interface DocumentRenderErrorOptions extends ErrorOptions {
  /** True only for transient failures a job may retry (ADR-0017 D6). */
  readonly retryable?: boolean;
}

export class DocumentRenderError extends Error {
  readonly retryable: boolean;

  constructor(
    readonly code: DocumentGenerationErrorCode,
    message: string,
    options: DocumentRenderErrorOptions = {},
  ) {
    super(message, options);
    this.name = 'DocumentRenderError';
    this.retryable = options.retryable ?? false;
  }
}

export const rendererUnavailable = (
  message: string,
  options?: DocumentRenderErrorOptions,
): DocumentRenderError =>
  new DocumentRenderError(
    DOCUMENT_GENERATION_ERROR_CODES.docgenRendererUnavailable,
    message,
    options,
  );

export const tooLarge = (message: string): DocumentRenderError =>
  new DocumentRenderError(DOCUMENT_GENERATION_ERROR_CODES.docgenExportTooLarge, message);
