import { createServer, type Server, type ServerResponse } from 'node:http';
import { createServer as createTcpServer, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { ObjectStorageError } from './object-storage.js';
import { S3ObjectStorage } from './s3-object-storage.js';

const NOW = new Date('2026-12-07T10:00:00.000Z');

function storage(forcePathStyle: boolean) {
  return new S3ObjectStorage(
    {
      endpoint: 'https://objects.example.test',
      region: 'auto',
      bucket: 'pm-files',
      forcePathStyle,
      accessKeyId: 'test-key-id',
      secretAccessKey: 'test-secret-value',
      upload: { accessKeyId: 'upload-key-id', secretAccessKey: 'upload-secret-value' },
    },
    () => NOW,
  );
}

/** Presigning is local computation, so the signed URL can be inspected without a provider. */
describe('S3ObjectStorage presigning', () => {
  it('signs uploads with the upload identity and downloads with the API identity', async () => {
    const signer = (url: string) =>
      new URL(url).searchParams.get('X-Amz-Credential')?.split('/')[0];
    const put = await storage(true).presignPut({
      key: 'pending/tenant/abc',
      contentType: 'application/pdf',
      sizeBytes: 1,
      expiresInSeconds: 60,
    });
    const get = await storage(true).presignGet({
      key: 't/tenant/stored/abc',
      expiresInSeconds: 60,
      contentDisposition: 'attachment',
      responseContentType: 'application/octet-stream',
    });

    expect([signer(put.url), signer(get.url)]).toEqual(['upload-key-id', 'test-key-id']);
  });

  it('signs a PUT for exactly the declared type and length, valid for the requested time', async () => {
    const request = await storage(true).presignPut({
      key: 'pending/tenant/abc',
      contentType: 'application/pdf',
      sizeBytes: 2048,
      expiresInSeconds: 300,
    });
    const url = new URL(request.url);

    expect(request.method).toBe('PUT');
    expect(request.headers).toEqual({
      'content-type': 'application/pdf',
      'content-length': '2048',
    });
    expect(request.expiresAt).toEqual(new Date('2026-12-07T10:05:00.000Z'));
    expect(url.pathname).toBe('/pm-files/pending/tenant/abc');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    const signedHeaders = url.searchParams.get('X-Amz-SignedHeaders')?.split(';') ?? [];
    expect(signedHeaders).toEqual(
      expect.arrayContaining(['content-length', 'content-type', 'host']),
    );
  });

  it('adds no checksum parameters, which several S3-compatible providers reject', async () => {
    const request = await storage(true).presignPut({
      key: 'k',
      contentType: 'image/png',
      sizeBytes: 1,
      expiresInSeconds: 60,
    });

    const names = [...new URL(request.url).searchParams.keys()].map((name) => name.toLowerCase());
    expect(names.filter((name) => name.includes('checksum'))).toEqual([]);
  });

  it('signs a GET that forces download and a neutral content type', async () => {
    const request = await storage(false).presignGet({
      key: 't/tenant/stored/abc',
      expiresInSeconds: 120,
      contentDisposition: 'attachment; filename="plan.pdf"',
      responseContentType: 'application/octet-stream',
    });
    const url = new URL(request.url);

    expect(request.method).toBe('GET');
    expect(url.hostname).toBe('pm-files.objects.example.test');
    expect(url.searchParams.get('response-content-disposition')).toBe(
      'attachment; filename="plan.pdf"',
    );
    expect(url.searchParams.get('response-content-type')).toBe('application/octet-stream');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('120');
  });
});

/** A provider that answers the headers and then misbehaves while sending the body. */
describe('S3ObjectStorage digest against a misbehaving provider', () => {
  let server: Server | undefined;
  afterEach(() => {
    server?.closeAllConnections();
    server?.close();
    server = undefined;
  });

  async function provider(body: (response: ServerResponse) => void): Promise<S3ObjectStorage> {
    server = createServer((_request, response) => {
      response.writeHead(200, { 'content-length': '100' });
      body(response);
    });
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    return new S3ObjectStorage({
      endpoint: `http://127.0.0.1:${String(port)}`,
      region: 'auto',
      bucket: 'pm-files',
      forcePathStyle: true,
      accessKeyId: 'test-key-id',
      secretAccessKey: 'test-secret-value',
      upload: { accessKeyId: 'upload-key-id', secretAccessKey: 'upload-secret-value' },
    });
  }

  it.each<[string, (response: ServerResponse) => void]>([
    ['stalls', (response) => response.write('x'.repeat(10))],
    ['cuts the connection', (response) => response.write('x', () => response.destroy())],
  ])('fails in time when the body %s', async (_label, body) => {
    const storage = await provider(body);
    const started = performance.now();

    await expect(
      storage.digest({ key: 'k', maxBytes: 100, timeoutMs: 500 }),
    ).rejects.toBeInstanceOf(ObjectStorageError);

    expect(performance.now() - started).toBeLessThan(5_000);
  });

  const read = async (storage: S3ObjectStorage, signal?: AbortSignal): Promise<number> => {
    let bytes = 0;
    for await (const chunk of storage.readStream('k', signal)) bytes += chunk.length;
    return bytes;
  };

  it('passes a whole body on, piece by piece', async () => {
    const storage = await provider((response) => response.end('x'.repeat(100)));

    await expect(read(storage)).resolves.toBe(100);
  });

  it('never ends a stream quietly when the connection is cut', async () => {
    const storage = await provider((response) => response.write('x', () => response.destroy()));

    await expect(read(storage)).rejects.toBeInstanceOf(ObjectStorageError);
  });

  it('stops reading a stalled body when the caller gives up', async () => {
    const storage = await provider((response) => response.write('x'.repeat(10)));

    await expect(read(storage, AbortSignal.timeout(500))).rejects.toBeInstanceOf(
      ObjectStorageError,
    );
  });
});

describe('S3ObjectStorage against a provider that accepts and never answers', () => {
  const stops: (() => Promise<void>)[] = [];
  afterEach(async () => {
    await Promise.all(stops.splice(0).map((stop) => stop()));
  });

  async function silentStorage(): Promise<S3ObjectStorage> {
    const sockets: Socket[] = [];
    const server = createTcpServer((socket) => sockets.push(socket));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    stops.push(
      () =>
        new Promise<void>((resolve) => {
          sockets.forEach((socket) => socket.destroy());
          server.close(() => {
            resolve();
          });
        }),
    );
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('the test server has no port');
    }
    return new S3ObjectStorage(
      {
        endpoint: `http://127.0.0.1:${String(address.port)}`,
        region: 'auto',
        bucket: 'pm-files',
        forcePathStyle: true,
        accessKeyId: 'test-key-id',
        secretAccessKey: 'test-secret-value',
        upload: { accessKeyId: 'upload-key-id', secretAccessKey: 'upload-secret-value' },
      },
      () => NOW,
      { socketIdleTimeoutMs: 200 },
    );
  }

  it.each([
    ['head', (target: S3ObjectStorage) => target.head('pending/tenant/abc')],
    [
      'copy',
      (target: S3ObjectStorage) =>
        target.copy({
          sourceKey: 'pending/tenant/abc',
          destinationKey: 't/tenant/stored/abc',
          expectedSourceEtag: '"etag"',
          contentType: 'application/pdf',
        }),
    ],
  ])(
    'gives up on %s instead of holding the caller for ever',
    async (operation, call) => {
      const target = await silentStorage();

      await expect(call(target)).rejects.toMatchObject({
        name: ObjectStorageError.name,
        operation,
      });
    },
    5_000,
  );
});
