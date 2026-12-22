/**
 * `DocumentRenderer` on the hardened Gotenberg render instance (ADR-0017 D1 and D3): one
 * conversion request (print, set metadata, remediate to PDF/A-2u), then an independent
 * validation of the bytes before they are called archival.
 */
import { createHash } from 'node:crypto';
import { DOCUMENT_GENERATION_ERROR_CODES as CODES } from '@pm/contracts';
import { findGlyphGaps } from '@pm/doc-templates';
import {
  DocumentRenderer,
  type RenderedDocument,
  type RenderRequest,
} from './document-renderer.js';
import { DocumentRenderError, rendererUnavailable, tooLarge } from './errors.js';
import { type LoadedFonts, loadFonts } from './font-store.js';
import { type GotenbergConnection, type GotenbergResponse, postForm } from './gotenberg-client.js';
import { DEFAULT_RENDER_LIMITS, type RenderLimits } from './limits.js';
import { countPages } from './page-count.js';
import { RenderSlots } from './render-slots.js';
import { assertAdmissible } from './request-guard.js';

/** Identifiers only: never HTML, text or field values. */
export interface RendererLogger {
  info(entry: object, message: string): void;
  warn(entry: object, message: string): void;
}

export interface GotenbergRendererOptions {
  readonly baseUrl: URL;
  readonly username: string;
  readonly password: string;
  readonly logger: RendererLogger;
  readonly limits?: Partial<RenderLimits>;
  /** Where the pinned font files are. */
  readonly fontDirectory?: URL;
}

const ARCHIVAL_PROFILE = 'PDF/A-2u';
const PRODUCER = 'MubinFlow';

const pdfDate = (date: Date): string => `D:${date.toISOString().replace(/[-:T]|\.\d{3}/g, '')}`;

function conversionForm({ bundle, createdAt }: RenderRequest, fonts: LoadedFonts): FormData {
  const form = new FormData();
  const add = (name: string, content: string | Uint8Array): void => {
    const part = typeof content === 'string' ? content : new Uint8Array(content);
    form.append('files', new Blob([part]), name);
  };
  add('index.html', bundle.indexHtml);
  for (const file of [...fonts.files, ...bundle.assets]) add(file.name, file.bytes);
  form.set('preferCssPageSize', 'true');
  form.set('printBackground', 'true');
  // Fonts load only when the layout first needs them. Printing before the network is idle
  // leaves that text out of the page without any error.
  form.set('skipNetworkIdleEvent', 'false');
  const date = pdfDate(createdAt);
  const stages: object[] = [
    {
      op: 'set-metadata',
      title: bundle.title,
      creator: `${bundle.template.id} v${bundle.template.version}`,
      producer: PRODUCER,
      creationDate: date,
      modDate: date,
    },
  ];
  // Always last: a later stage can break conformance.
  if (bundle.archivalProfile === 'pdfa-2u') {
    stages.push({ op: 'remediate', profile: ARCHIVAL_PROFILE, language: bundle.locale });
  }
  form.set('stages', JSON.stringify(stages));
  return form;
}

const noncompliant = (reason: string): DocumentRenderError =>
  new DocumentRenderError(
    CODES.docgenPdfaNoncompliant,
    `Output is not ${ARCHIVAL_PROFILE}: ${reason}`,
  );

function assertRemediated({ headers }: GotenbergResponse): void {
  for (const name of ['gotenberg-remediation-residual', 'gotenberg-remediation-rolled-back']) {
    if (headers.get(name) !== '0')
      throw noncompliant(`${name} is ${headers.get(name) ?? 'absent'}`);
  }
}

type ValidationReport = Record<string, { compliant?: unknown } | undefined>;

function parseReport(body: Uint8Array, trace: string): ValidationReport {
  try {
    return JSON.parse(Buffer.from(body).toString('utf8')) as ValidationReport;
  } catch (cause) {
    throw rendererUnavailable(`The validator's report cannot be read (trace ${trace})`, { cause });
  }
}

export class GotenbergRenderer extends DocumentRenderer {
  private readonly limits: RenderLimits;
  private readonly slots: RenderSlots;
  private readonly connection: GotenbergConnection;
  private fonts: Promise<LoadedFonts> | undefined;

  constructor(private readonly options: GotenbergRendererOptions) {
    super();
    this.limits = { ...DEFAULT_RENDER_LIMITS, ...options.limits };
    this.slots = new RenderSlots(this.limits.concurrency, this.limits.queued);
    this.connection = {
      baseUrl: options.baseUrl,
      username: options.username,
      password: options.password,
      maxResponseBytes: this.limits.maxOutputBytes,
    };
  }

  async render(request: RenderRequest): Promise<RenderedDocument> {
    const { bundle, correlationId } = request;
    assertAdmissible(request, this.limits);
    const deadline = AbortSignal.timeout(this.limits.timeoutMs);
    const signal = request.signal ? AbortSignal.any([deadline, request.signal]) : deadline;
    const startedAt = performance.now();
    try {
      const result = await this.slots.run(signal, () => this.convert(request, signal));
      this.options.logger.info(
        {
          correlationId,
          template: bundle.template,
          bytes: result.pdf.byteLength,
          pages: result.pageCount,
          sha256: result.sha256,
          rendererVersion: result.rendererVersion,
          durationMs: Math.round(performance.now() - startedAt),
        },
        'document rendered',
      );
      return result;
    } catch (error) {
      const failure = this.failure(error, request, deadline);
      this.logFailure(failure, request, Math.round(performance.now() - startedAt));
      throw failure;
    }
  }

  /** The code and identifiers only: a message can quote what the renderer read on the page. */
  private logFailure(failure: unknown, request: RenderRequest, durationMs: number): void {
    const known = failure instanceof DocumentRenderError ? failure : undefined;
    this.options.logger.warn(
      {
        code: known?.code,
        retryable: known?.retryable,
        errorName: failure instanceof Error ? failure.name : typeof failure,
        correlationId: request.correlationId,
        template: request.bundle.template,
        durationMs,
      },
      'document render failed',
    );
  }

  private failure(error: unknown, request: RenderRequest, deadline: AbortSignal): unknown {
    const trace = request.correlationId;
    if (request.signal?.aborted) {
      return new DocumentRenderError(CODES.docgenCancelled, `Render cancelled (trace ${trace})`, {
        cause: error,
      });
    }
    if (deadline.aborted) {
      return new DocumentRenderError(
        CODES.docgenRenderTimeout,
        `Render exceeded ${this.limits.timeoutMs} ms (trace ${trace})`,
        { cause: error },
      );
    }
    return error;
  }

  private async convert(request: RenderRequest, signal: AbortSignal): Promise<RenderedDocument> {
    const { bundle, correlationId } = request;
    const fonts = await this.loadedFonts();
    this.warnAboutMissingGlyphs(request, fonts);
    const response = await postForm(this.connection, {
      route: 'forms/chromium/convert/html',
      form: conversionForm(request, fonts),
      correlationId,
      signal,
    });
    if (bundle.archivalProfile === 'pdfa-2u') {
      assertRemediated(response);
      await this.validate(response.body, correlationId, signal);
    }
    const pageCount = await countPages(response.body);
    if (pageCount > this.limits.maxPages) {
      throw tooLarge(`Document has ${pageCount} pages, more than ${this.limits.maxPages}`);
    }
    return {
      pdf: response.body,
      sha256: createHash('sha256').update(response.body).digest('hex'),
      pageCount,
      profile: bundle.archivalProfile,
      rendererVersion: response.headers.get('gotenberg-version') ?? 'unknown',
    };
  }

  private async validate(
    pdf: Uint8Array,
    correlationId: string,
    signal: AbortSignal,
  ): Promise<void> {
    const form = new FormData();
    form.append('files', new Blob([new Uint8Array(pdf)]), 'document.pdf');
    form.set('profile', ARCHIVAL_PROFILE);
    const { body } = await postForm(this.connection, {
      route: 'forms/pdf/validate',
      form,
      correlationId,
      signal,
    });
    const report = parseReport(body, correlationId);
    if (report['document.pdf']?.compliant !== true) throw noncompliant('the validator refused it');
  }

  private loadedFonts(): Promise<LoadedFonts> {
    // A failed load is not cached: the next render tries again and reports the same cause.
    this.fonts ??= loadFonts(this.options.fontDirectory).catch((cause: unknown) => {
      this.fonts = undefined;
      throw rendererUnavailable('The bundled fonts cannot be loaded', { cause });
    });
    return this.fonts;
  }

  private warnAboutMissingGlyphs(
    { bundle, correlationId }: RenderRequest,
    fonts: LoadedFonts,
  ): void {
    const fields = findGlyphGaps(bundle.textFields, fonts.coverage);
    if (fields.length === 0) return;
    this.options.logger.warn(
      { code: CODES.docgenGlyphMissing, correlationId, template: bundle.template, fields },
      'text has characters with no glyph in the bundled fonts',
    );
  }
}
