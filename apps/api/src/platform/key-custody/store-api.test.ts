import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { HttpGuardedStore, type StoreTimeouts } from './store-api.js';

/** A snapshot may take long, but it must keep coming. The store is a local stand-in. */

let directory: string;
let server: Server;
let ca: string;
let tokenFile: string;
let download: (response: ServerResponse) => void;

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'pm-store-api-'));
  const keyFile = path.join(directory, 'tls.key');
  const certFile = path.join(directory, 'tls.crt');
  execFileSync(
    'openssl',
    [
      ...'req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost'.split(' '),
      ...['-addext', 'subjectAltName=DNS:localhost'],
      ...['-keyout', keyFile, '-out', certFile],
    ],
    { stdio: 'ignore' },
  );
  ca = await readFile(certFile, 'utf8');
  tokenFile = path.join(directory, 'token');
  await writeFile(tokenFile, 'token');
  server = createServer({ key: await readFile(keyFile), cert: ca }, (request, response) => {
    if (request.url === '/v1/sys/storage/raft/snapshot') download(response);
    else response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
});

afterAll(async () => {
  server.closeAllConnections();
  server.close();
  await rm(directory, { recursive: true, force: true });
});

const snapshot = (timeouts: StoreTimeouts, onProgress: () => void = () => undefined) => {
  const { port } = server.address() as AddressInfo;
  const url = `https://localhost:${String(port)}`;
  const file = path.join(directory, `${String(Math.random()).slice(2)}.snap`);
  return new HttpGuardedStore({ url, ca, tokenFile }, timeouts).snapshot(file, onProgress);
};

/** Sends one byte every `everyMs`, `count` times, then ends. */
const trickle = (everyMs: number, count: number) => (response: ServerResponse) => {
  let sent = 0;
  const timer = setInterval(() => {
    response.write('x');
    sent += 1;
    if (sent === count) response.end();
  }, everyMs);
  response.on('close', () => {
    clearInterval(timer);
  });
};

describe('the timeouts of a snapshot download', () => {
  it('lets a download that keeps coming outlast the idle timeout', async () => {
    download = trickle(100, 8);

    const progress = vi.fn();

    await expect(snapshot({ idleMs: 500, totalMs: 10_000 }, progress)).resolves.toBeUndefined();
    expect(progress.mock.calls.length).toBeGreaterThan(1);
  });

  it('ends a download that stops coming', async () => {
    download = (response) => {
      response.write('x');
    };

    const started = Date.now();

    await expect(snapshot({ idleMs: 200, totalMs: 10_000 })).rejects.toThrow();
    // Well before the total limit, so it was the idle one that ended it.
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('ends a download that trickles on for longer than the total', async () => {
    download = trickle(50, 1_000);

    await expect(snapshot({ idleMs: 500, totalMs: 600 })).rejects.toThrow();
  });
});
