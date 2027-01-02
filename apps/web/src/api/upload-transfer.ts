/**
 * The two parts of an upload the API client does not do: the bytes go straight to object storage,
 * and their fingerprint is computed here.
 */

/** The bytes did not reach storage. The message carries no address: it is signed. */
export class UploadFailedError extends Error {
  override readonly name = 'UploadFailedError';
  constructor(readonly status: number) {
    super(`The file could not be uploaded (status ${String(status)}).`);
  }
}

export type SendFile = (request: {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Blob;
  /** From 0 to 1. */
  readonly onProgress: (sent: number) => void;
}) => Promise<void>;

/** `fetch` reports no upload progress, so this is an `XMLHttpRequest`. */
export const sendFile: SendFile = ({ url, headers, body, onProgress }) =>
  new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('PUT', url);
    for (const [name, value] of Object.entries(headers)) {
      // Signed too, but only the browser may set it, and it sets the body's true length.
      if (name.toLowerCase() !== 'content-length') request.setRequestHeader(name, value);
    }
    request.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    });
    request.addEventListener('load', () => {
      if (request.status >= 200 && request.status < 300) resolve();
      else reject(new UploadFailedError(request.status));
    });
    request.addEventListener('error', () => {
      reject(new UploadFailedError(0));
    });
    request.send(body);
  });

/**
 * SHA-256 as lowercase hex. WebCrypto takes the file whole, which suits the default size limit of
 * 100 MB; a much larger limit would need a hash fed in pieces.
 */
export async function sha256Of(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * A browser leaves the type empty for some files; the server then refuses what it does not take.
 * No two browsers agree on a type for a DXF, so its name decides.
 */
/** A type the browser gets wrong or does not know is told by the file's ending. */
const BY_ENDING = [
  [/\.dxf$/i, 'image/vnd.dxf'],
  // Windows with a spreadsheet program installed calls a CSV an Excel file.
  [/\.csv$/i, 'text/csv'],
] as const;

export const contentTypeOf = (file: File): string =>
  BY_ENDING.find(([ending]) => ending.test(file.name))?.[1] ??
  (file.type || 'application/octet-stream');
