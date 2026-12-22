import { afterEach, describe, expect, it } from 'vitest';
import { type HealthServer, startHealthServer } from './health-server.js';

let server: HealthServer | undefined;

afterEach(async () => {
  await server?.close();
  server = undefined;
});

const start = async (
  options: Partial<Parameters<typeof startHealthServer>[0]> = {},
): Promise<string> => {
  server = await startHealthServer({
    host: '127.0.0.1',
    port: 0,
    timeoutMs: 100,
    isAlive: () => true,
    checks: { database: () => Promise.resolve() },
    ...options,
  });
  return `http://127.0.0.1:${String(server.port)}`;
};

const get = async (url: string): Promise<{ status: number; body: unknown }> => {
  const response = await fetch(url);
  const text = await response.text();
  return { status: response.status, body: text === '' ? null : (JSON.parse(text) as unknown) };
};

describe('process health endpoints', () => {
  it('is ready when every check passes', async () => {
    const base = await start();

    await expect(get(`${base}/readyz`)).resolves.toEqual({
      status: 200,
      body: { status: 'ready', checks: { database: 'up' } },
    });
  });

  it('reports a failing or hanging check without its error text', async () => {
    const base = await start({
      checks: {
        database: () => Promise.reject(new Error('password authentication failed for db-host')),
        valkey: () => new Promise<void>(() => undefined),
      },
    });

    await expect(get(`${base}/readyz`)).resolves.toEqual({
      status: 503,
      body: { status: 'not_ready', checks: { database: 'down', valkey: 'down' } },
    });
  });

  it('stays live but unready while draining', async () => {
    const base = await start();

    server?.drain();

    expect((await get(`${base}/readyz`)).status).toBe(503);
    expect((await get(`${base}/healthz`)).status).toBe(200);
  });

  it('fails liveness on a fatal state without touching dependencies', async () => {
    let checked = 0;
    const base = await start({
      isAlive: () => false,
      checks: {
        database: () => {
          checked += 1;
          return Promise.resolve();
        },
      },
    });

    expect((await get(`${base}/healthz`)).status).toBe(503);
    expect(checked).toBe(0);
  });

  it('serves no other route', async () => {
    const base = await start();

    expect((await get(`${base}/api/health`)).status).toBe(404);
    expect((await fetch(`${base}/healthz`, { method: 'POST' })).status).toBe(404);
  });
});

describe('health server details', () => {
  it('reports a detail that is down without turning readiness off', async () => {
    const server = await startHealthServer({
      host: '127.0.0.1',
      port: 0,
      timeoutMs: 100,
      isAlive: () => true,
      checks: { database: () => Promise.resolve() },
      details: { installation: () => 'down' },
    });
    try {
      const response = await fetch(`http://127.0.0.1:${String(server.port)}/readyz`);

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        status: 'ready',
        checks: { database: 'up', installation: 'down' },
      });
    } finally {
      await server.close();
    }
  });
});
