/** The adapter against a scripted HTTP server: every answer maps to one typed outcome. */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pageText, transmittalV1 } from '@pm/doc-templates';
import { SAMPLE_THEME_EN, SAMPLE_TRANSMITTAL_EN } from '@pm/doc-templates/fixtures';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DocumentRenderError } from './errors.js';
import { GotenbergRenderer } from './gotenberg-renderer.js';
import type { RenderLimits } from './limits.js';
import type { RenderRequest } from './document-renderer.js';
import { type PdfContent, type PdfContentReader, readPdfContent } from './pdf-content.js';

const bundle = transmittalV1.compose({
  data: SAMPLE_TRANSMITTAL_EN,
  theme: SAMPLE_THEME_EN,
  locale: 'en',
});
const request: RenderRequest = {
  bundle,
  createdAt: new Date('2026-03-17T08:00:00Z'),
  correlationId: 'job-1',
};
const plain: RenderRequest = { ...request, bundle: { ...bundle, archivalProfile: 'plain' } };

/** A two-page PDF, hand-built so that no renderer is needed. */
const TWO_PAGES = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n' +
    '2 0 obj<</Type/Pages/Count 2/Kids[3 0 R 4 0 R]>>endobj\n' +
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 10 10]>>endobj\n' +
    '4 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 10 10]>>endobj\n' +
    'trailer<</Root 1 0 R>>\n%%EOF\n',
);

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

const remediated = {
  'gotenberg-remediation-residual': '0',
  'gotenberg-remediation-rolled-back': '0',
};

const respond =
  (status: number, body: Buffer | string = '', headers: Record<string, string> = {}): Handler =>
  (_request, response) => {
    response.writeHead(status, { 'gotenberg-version': '9.14.0', ...headers });
    response.end(body);
  };

const compliant = respond(200, JSON.stringify({ 'document.pdf': { compliant: true } }));

let server: Server;
let baseUrl: URL;
let convert: Handler;
let validate: Handler;
const seen: { url: string; headers: IncomingMessage['headers']; body: string }[] = [];
const warnings: object[] = [];

beforeAll(async () => {
  server = createServer((incoming, response) => {
    const chunks: Buffer[] = [];
    incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
    incoming.on('end', () => {
      seen.push({
        url: incoming.url ?? '',
        headers: incoming.headers,
        body: Buffer.concat(chunks).toString('latin1'),
      });
      (incoming.url?.endsWith('validate') ? validate : convert)(incoming, response);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

beforeEach(() => {
  convert = respond(200, TWO_PAGES, remediated);
  validate = compliant;
  seen.length = 0;
  warnings.length = 0;
});

/** The stand-in file holds no text: its pages are really counted, the rest is what the page says. */
const reader =
  (found: Partial<PdfContent>): PdfContentReader =>
  async (pdf, limits) => ({
    ...(await readPdfContent(pdf, limits)),
    text: pageText(bundle.indexHtml),
    fonts: ['IBMPlexSans-Regular'],
    ...found,
  });

const renderer = (
  limits: Partial<RenderLimits> = {},
  url: URL = baseUrl,
  found: Partial<PdfContent> = {},
): GotenbergRenderer =>
  new GotenbergRenderer({
    readContent: reader(found),
    baseUrl: url,
    username: 'renderer',
    password: 'test-only',
    limits,
    logger: { info: () => undefined, warn: (entry) => warnings.push(entry) },
  });

async function failureOf(promise: Promise<unknown>): Promise<DocumentRenderError> {
  const error: unknown = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(DocumentRenderError);
  return error as DocumentRenderError;
}

describe('a successful render', () => {
  it('returns_the_bytes_their_hash_and_page_count', async () => {
    const result = await renderer().render(request);
    expect(result).toMatchObject({ pageCount: 2, profile: 'pdfa-2u', rendererVersion: '9.14.0' });
    expect(Buffer.from(result.pdf).equals(TWO_PAGES)).toBe(true);
    expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('sends_the_page_the_fonts_the_stages_and_the_trace_with_credentials', async () => {
    await renderer().render(request);
    const [conversion, validation] = seen;
    expect(conversion?.url).toBe('/forms/chromium/convert/html');
    expect(conversion?.headers['gotenberg-trace']).toBe('job-1');
    expect(conversion?.headers.authorization).toBe(
      `Basic ${Buffer.from('renderer:test-only').toString('base64')}`,
    );
    for (const name of ['index.html', 'Alexandria_400Regular.ttf', 'NotoSansArabic-Regular.ttf']) {
      expect(conversion?.body).toContain(`filename="${name}"`);
    }
    expect(conversion?.body).toContain('"creationDate":"D:20260317080000Z"');
    expect(conversion?.body).toMatch(/name="skipNetworkIdleEvent"\r\n\r\nfalse/);
    expect(conversion?.body).toMatch(/"op":"remediate","profile":"PDF\/A-2u","language":"en"\}\]/);
    expect(validation?.url).toBe('/forms/pdf/validate');
  });

  it('neither_remediates_nor_validates_a_plain_export', async () => {
    convert = respond(200, TWO_PAGES);
    await expect(renderer().render(plain)).resolves.toMatchObject({ profile: 'plain' });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.body).not.toContain('remediate');
  });
});

describe('incomplete content', () => {
  it('says_what_to_write_in_place_of_the_dirham_sign', async () => {
    const withSign = { ...bundle, textFields: { 'data.subject': '500 \u{20C3}' } };
    const error = await failureOf(renderer().render({ ...request, bundle: withSign }));
    expect(error.message).toContain('write AED in English and درهم in Arabic');
  });

  it('refuses_a_character_no_font_has_before_calling_the_renderer', async () => {
    const withGap = { ...bundle, textFields: { 'data.subject': 'سري 工' } };
    const error = await failureOf(renderer().render({ ...request, bundle: withGap }));
    expect(error).toMatchObject({
      code: 'DOCGEN_GLYPH_MISSING',
      retryable: false,
      defects: [{ kind: 'glyph_missing', field: 'data.subject', codePoint: 'U+5DE5' }],
    });
    expect(seen).toEqual([]);
    expect(error.message).toContain('glyph_missing data.subject U+5DE5');
    expect(error.message + JSON.stringify(warnings)).not.toMatch(/سري|工/);
  });

  it('refuses_a_file_that_lacks_text_of_the_page_and_logs_it', async () => {
    const error = await failureOf(renderer({}, baseUrl, { text: '' }).render(request));
    expect(error).toMatchObject({ code: 'DOCGEN_CONTENT_LOST' });
    expect(warnings).toEqual([
      expect.objectContaining({ code: 'DOCGEN_CONTENT_LOST', kinds: ['text_lost'], missing: [] }),
    ]);
    // The typed error keeps the detail; its message and the log do not.
    expect(error).toHaveProperty(
      'defects',
      expect.arrayContaining([
        expect.objectContaining({ kind: 'text_lost', field: 'data.subject' }),
      ]),
    );
    expect(error.message).toContain('text_lost data.subject');
    expect(error.message + JSON.stringify(error)).not.toContain('U+');
    expect(JSON.stringify(warnings)).not.toContain('U+');
  });
});

describe('failures', () => {
  it('types_an_answer_that_is_not_a_readable_pdf', async () => {
    convert = respond(200, 'not a pdf', remediated);
    const error = await failureOf(renderer().render(request));
    expect(error).toMatchObject({ code: 'DOCGEN_RENDERER_UNAVAILABLE', retryable: false });
    expect(error.message).toContain('cannot be read');
  });

  it('types_a_validator_report_that_is_not_json', async () => {
    validate = respond(200, '<html>proxy error</html>');
    const error = await failureOf(renderer().render(request));
    expect(error).toMatchObject({ code: 'DOCGEN_RENDERER_UNAVAILABLE', retryable: false });
  });

  it('types_a_font_that_cannot_be_loaded', async () => {
    const broken = new GotenbergRenderer({
      baseUrl,
      username: 'renderer',
      password: 'test-only',
      fontDirectory: new URL('file:///nonexistent/'),
      logger: { info: () => undefined, warn: (entry) => warnings.push(entry) },
    });
    const error = await failureOf(broken.render(request));
    expect(error).toMatchObject({ code: 'DOCGEN_RENDERER_UNAVAILABLE', retryable: false });
    expect(error.message).toContain('fonts');
  });

  it('logs_a_failure_with_identifiers_and_no_text', async () => {
    convert = respond(400, `bad page ${SAMPLE_TRANSMITTAL_EN.subject}`);
    await failureOf(renderer().render(request));
    expect(warnings).toEqual([
      expect.objectContaining({ code: 'DOCGEN_INPUT_INVALID', correlationId: 'job-1' }),
    ]);
    expect(JSON.stringify(warnings)).not.toContain(SAMPLE_TRANSMITTAL_EN.subject);
  });

  it('does_not_read_an_endless_error_body', async () => {
    convert = (_incoming, response) => {
      response.writeHead(500);
      const timer = setInterval(() => response.write('x'.repeat(1_000)), 1);
      response.on('close', () => {
        clearInterval(timer);
      });
    };
    const error = await failureOf(renderer({ timeoutMs: 3_000 }).render(request));
    expect(error.code).toBe('DOCGEN_RENDERER_UNAVAILABLE');
  });

  it.each([
    [429, 'DOCGEN_RENDERER_UNAVAILABLE', true],
    [503, 'DOCGEN_RENDERER_UNAVAILABLE', true],
    [500, 'DOCGEN_RENDERER_UNAVAILABLE', false],
    [401, 'DOCGEN_RENDERER_UNAVAILABLE', false],
    [400, 'DOCGEN_INPUT_INVALID', false],
    [413, 'DOCGEN_EXPORT_TOO_LARGE', false],
  ])('maps_status_%i_to_%s', async (status, code, retryable) => {
    convert = respond(status, 'reason');
    await expect(failureOf(renderer().render(request))).resolves.toMatchObject({ code, retryable });
  });

  it('treats_a_refused_connection_as_retryable', async () => {
    const closed = new URL('http://127.0.0.1:1/');
    await expect(failureOf(renderer({}, closed).render(request))).resolves.toMatchObject({
      code: 'DOCGEN_RENDERER_UNAVAILABLE',
      retryable: true,
    });
  });

  it('never_follows_a_redirect', async () => {
    convert = respond(302, '', { location: 'http://127.0.0.1:1/' });
    await expect(failureOf(renderer().render(request))).resolves.toMatchObject({
      code: 'DOCGEN_RENDERER_UNAVAILABLE',
    });
  });

  it.each([
    ['a_residual_violation', { ...remediated, 'gotenberg-remediation-residual': '2' }],
    ['a_rolled_back_fix', { ...remediated, 'gotenberg-remediation-rolled-back': '1' }],
    ['no_remediation_report', {}],
  ])('refuses_%s', async (_name, headers) => {
    convert = respond(200, TWO_PAGES, headers);
    await expect(failureOf(renderer().render(request))).resolves.toMatchObject({
      code: 'DOCGEN_PDFA_NONCOMPLIANT',
    });
  });

  it('refuses_a_file_the_validator_rejects', async () => {
    validate = respond(200, JSON.stringify({ 'document.pdf': { compliant: false } }));
    await expect(failureOf(renderer().render(request))).resolves.toMatchObject({
      code: 'DOCGEN_PDFA_NONCOMPLIANT',
    });
  });

  it('times_out_a_render_that_hangs', async () => {
    convert = () => undefined;
    await expect(failureOf(renderer({ timeoutMs: 100 }).render(request))).resolves.toMatchObject({
      code: 'DOCGEN_RENDER_TIMEOUT',
      retryable: false,
    });
  });

  it('reports_a_cancelled_render_as_cancelled', async () => {
    convert = () => undefined;
    const controller = new AbortController();
    const pending = failureOf(renderer().render({ ...request, signal: controller.signal }));
    controller.abort();
    await expect(pending).resolves.toMatchObject({ code: 'DOCGEN_CANCELLED' });
  });

  it.each([
    ['output_bytes', { maxOutputBytes: 100 }],
    ['pages', { maxPages: 1 }],
    ['input_bytes', { maxInputBytes: 100 }],
  ])('refuses_a_document_over_the_limit_on_%s', async (_name, limits) => {
    await expect(failureOf(renderer(limits).render(request))).resolves.toMatchObject({
      code: 'DOCGEN_EXPORT_TOO_LARGE',
    });
  });

  it('refuses_a_correlation_id_that_could_add_a_header', async () => {
    const hostile = { ...request, correlationId: 'a\r\nx-injected: 1' };
    await expect(failureOf(renderer().render(hostile))).resolves.toMatchObject({
      code: 'DOCGEN_INPUT_INVALID',
    });
    expect(seen).toHaveLength(0);
  });

  it('refuses_a_render_when_the_queue_is_full', async () => {
    convert = () => undefined;
    const busy = renderer({ concurrency: 1, queued: 0, timeoutMs: 200 });
    const first = failureOf(busy.render(request));
    await expect(failureOf(busy.render(request))).resolves.toMatchObject({
      code: 'DOCGEN_RENDERER_UNAVAILABLE',
      retryable: true,
    });
    await expect(first).resolves.toMatchObject({ code: 'DOCGEN_RENDER_TIMEOUT' });
  });
});
