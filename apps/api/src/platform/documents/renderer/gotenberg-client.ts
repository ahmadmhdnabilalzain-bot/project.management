/**
 * The HTTP transport to the Gotenberg render instance: authentication, a multipart body,
 * a bounded response and one typed error per failure. It knows nothing about templates.
 */
import { DOCUMENT_GENERATION_ERROR_CODES as CODES } from '@pm/contracts';
import { DocumentRenderError, rendererUnavailable, tooLarge } from './errors.js';

export interface GotenbergConnection {
  readonly baseUrl: URL;
  readonly username: string;
  readonly password: string;
  readonly maxResponseBytes: number;
}

export interface GotenbergResponse {
  readonly body: Uint8Array;
  readonly headers: Headers;
}

export interface GotenbergCall {
  readonly route: string;
  readonly form: FormData;
  readonly correlationId: string;
  readonly signal: AbortSignal;
}

function statusError(status: number, trace: string, detail: string): DocumentRenderError {
  const context = `renderer answered ${status} (trace ${trace})`;
  // 409 is a page that could not be loaded as sent.
  if (status === 400 || status === 409) {
    return new DocumentRenderError(CODES.docgenInputInvalid, context, { detail });
  }
  if (status === 413) return tooLarge(context);
  return rendererUnavailable(context, { retryable: status === 429 || status === 503 });
}

async function readBounded(response: Response, maxBytes: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (response.body === null) return new Uint8Array();
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > maxBytes) throw tooLarge(`Renderer output is larger than ${maxBytes} bytes`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** The start of an error body. The rest is never read: it may not end. */
async function readDetail(response: Response, maxBytes = 200): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (response.body === null) return '';
  // Leaving the loop cancels the stream.
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    chunks.push(chunk);
    size += chunk.byteLength;
    if (size >= maxBytes) break;
  }
  return Buffer.concat(chunks).subarray(0, maxBytes).toString('utf8');
}

export async function postForm(
  connection: GotenbergConnection,
  { route, form, correlationId, signal }: GotenbergCall,
): Promise<GotenbergResponse> {
  const { baseUrl, username, password, maxResponseBytes } = connection;
  try {
    const response = await fetch(new URL(route, baseUrl), {
      method: 'POST',
      body: form,
      redirect: 'error',
      signal,
      headers: {
        authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`,
        'gotenberg-trace': correlationId,
      },
    });
    if (!response.ok) {
      throw statusError(response.status, correlationId, await readDetail(response));
    }
    return { body: await readBounded(response, maxResponseBytes), headers: response.headers };
  } catch (error) {
    if (error instanceof DocumentRenderError || signal.aborted) throw error;
    throw rendererUnavailable(`Renderer request failed (trace ${correlationId})`, {
      retryable: true,
      cause: error,
    });
  }
}
