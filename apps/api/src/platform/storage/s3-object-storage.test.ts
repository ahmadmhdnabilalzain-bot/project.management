import { describe, expect, it } from 'vitest';
import { S3ObjectStorage } from './s3-object-storage.js';

const NOW = new Date('2026-12-07T10:00:00.000Z');

function storage(forcePathStyle: boolean) {
  return new S3ObjectStorage(
    {
      endpointUrl: 'https://objects.example.test',
      region: 'auto',
      bucket: 'pm-files',
      forcePathStyle,
      accessKeyId: 'test-key-id',
      secretAccessKey: 'test-secret-value',
    },
    () => NOW,
  );
}

/** Presigning is local computation, so the signed URL can be inspected without a provider. */
describe('S3ObjectStorage presigning', () => {
  it('signs a PUT for exactly the declared type and length, valid for the requested time', async () => {
    const request = await storage(true).presignPut({
      key: 't/tenant/pending/abc',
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
    expect(url.pathname).toBe('/pm-files/t/tenant/pending/abc');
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
