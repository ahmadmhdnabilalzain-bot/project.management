import { once } from 'node:events';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';

/**
 * A TCP proxy that can stop delivering what the client sends, to stand in for a stalled network
 * between the API and PostgreSQL. Held bytes are delayed, never lost: `resume` delivers them, and
 * so does the client closing its socket (as TCP would), so the server always sees every statement
 * the client really sent before it sees the disconnect. `stop` resolves once the server is done.
 */
export interface StallProxy {
  readonly port: number;
  stall(): void;
  resume(): void;
  stop(): Promise<void>;
}

export async function startStallProxy(target: { host: string; port: number }): Promise<StallProxy> {
  let stalled = false;
  const flushers = new Set<() => void>();
  const clients = new Set<Socket>();
  const serverClosed: Promise<void>[] = [];

  const server = createServer((client) => {
    const upstream = connect(target.port, target.host);
    const held: Buffer[] = [];
    const flush = (): void => {
      held.splice(0).forEach((chunk) => upstream.write(chunk));
    };
    flushers.add(flush);
    clients.add(client);
    serverClosed.push(
      new Promise((resolve) => {
        upstream.once('close', () => {
          resolve();
        });
      }),
    );
    client.on('data', (chunk: Buffer) => {
      if (stalled) {
        held.push(chunk);
      } else {
        upstream.write(chunk);
      }
    });
    upstream.on('data', (chunk: Buffer) => client.write(chunk));
    client.on('close', () => {
      flush();
      flushers.delete(flush);
      upstream.end();
    });
    upstream.on('close', () => client.end());
    // A reset on either side ends the pair through the `close` handlers above.
    client.on('error', () => client.destroy());
    upstream.on('error', () => upstream.destroy());
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  return {
    port: (server.address() as AddressInfo).port,
    stall: () => {
      stalled = true;
    },
    resume: () => {
      stalled = false;
      flushers.forEach((flush) => {
        flush();
      });
    },
    stop: async () => {
      // Only the client side is cut. Each upstream then delivers what it held and ends, and
      // PostgreSQL closes it after running those statements: waiting for that means nothing
      // from one test can still land in the next.
      clients.forEach((client) => {
        client.destroy();
      });
      await Promise.all(serverClosed);
      server.close();
      await once(server, 'close');
    },
  };
}
