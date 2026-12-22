import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * The only HTTP surface of a background process (ADR-0013 D11, ADR-0018 O7): `/healthz` says a
 * restart would not help, `/readyz` that its dependencies answer. Bodies carry statuses only.
 */
/** What one part of a process contributes to its health routes. */
export interface HealthProbes {
  /** False only in a fatal state, for example a loop that stopped. Never a dependency check. */
  readonly isAlive: () => boolean;
  /** Named readiness checks; one that rejects or times out is `down`. */
  readonly checks: Readonly<Record<string, () => Promise<void>>>;
  /** Statuses reported beside the checks that never turn readiness off. */
  readonly details?: Readonly<Record<string, () => 'up' | 'down'>>;
}

export interface HealthServerOptions extends HealthProbes {
  readonly host: string;
  readonly port: number;
  /** Bound on each readiness check. */
  readonly timeoutMs: number;
}

export interface HealthServer {
  readonly port: number;
  /** Turns readiness off for good, at the start of a shutdown. */
  drain(): void;
  close(): Promise<void>;
}

async function isUp(check: () => Promise<void>, timeoutMs: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<boolean>((resolve) => {
    timer = setTimeout(resolve, timeoutMs, false);
  });
  try {
    return await Promise.race([
      check().then(
        () => true,
        () => false,
      ),
      deadline,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function send(response: ServerResponse, status: number, body?: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(body === undefined ? undefined : JSON.stringify(body));
}

export async function startHealthServer(options: HealthServerOptions): Promise<HealthServer> {
  let draining = false;

  const ready = async (response: ServerResponse): Promise<void> => {
    const results = await Promise.all(
      Object.entries(options.checks).map(
        async ([name, check]) => [name, await isUp(check, options.timeoutMs)] as const,
      ),
    );
    const ok = !draining && results.every(([, up]) => up);
    send(response, ok ? 200 : 503, {
      status: ok ? 'ready' : 'not_ready',
      checks: {
        ...Object.fromEntries(results.map(([name, up]) => [name, up ? 'up' : 'down'])),
        ...Object.fromEntries(
          Object.entries(options.details ?? {}).map(([name, status]) => [name, status()]),
        ),
      },
    });
  };

  const server = createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/healthz') {
      const alive = options.isAlive();
      send(response, alive ? 200 : 503, { status: alive ? 'ok' : 'failed' });
    } else if (request.method === 'GET' && request.url === '/readyz') {
      void ready(response);
    } else {
      send(response, 404);
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  return {
    port: (server.address() as AddressInfo).port,
    drain: () => {
      draining = true;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
        server.closeAllConnections();
      }),
  };
}
