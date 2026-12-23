import { afterEach, describe, expect, it, vi } from 'vitest';
import { sendFile, sha256Of, UploadFailedError } from './upload-transfer';

class FakeRequest extends EventTarget {
  static last: FakeRequest;
  static status = 200;
  readonly upload = new EventTarget();
  readonly headers: Record<string, string> = {};
  status = 0;
  constructor() {
    super();
    FakeRequest.last = this;
  }
  open = vi.fn();
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send() {
    this.status = FakeRequest.status;
    this.dispatchEvent(new Event('load'));
  }
}

const put = () =>
  sendFile({
    url: 'https://storage.example.test/slot',
    headers: { 'content-type': 'application/pdf', 'content-length': '3' },
    body: new Blob(['abc']),
    onProgress: vi.fn(),
  });

describe('the upload to storage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    FakeRequest.status = 200;
  });

  it('sends_the_signed_headers_and_leaves_the_length_to_the_browser', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeRequest);
    await put();
    expect(FakeRequest.last.headers).toEqual({ 'content-type': 'application/pdf' });
  });

  it('fails_without_naming_the_signed_address', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeRequest);
    FakeRequest.status = 403;
    const error = await put().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(UploadFailedError);
    expect(String(error)).not.toContain('storage.example');
  });

  it('fingerprints_the_bytes', async () => {
    const bytes = new TextEncoder().encode('abc');
    const blob = { arrayBuffer: () => Promise.resolve(bytes.buffer) } as Blob;
    await expect(sha256Of(blob)).resolves.toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});
