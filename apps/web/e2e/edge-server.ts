import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { promisify } from 'node:util';

// Stand-ins for the two origins of an installation: the edge, which serves the built app with the
// policy of infra/edge/Caddyfile, and object storage, which serves a file over signed links.

const CADDYFILE = join(process.cwd(), '../../infra/edge/Caddyfile');
const CORS_TEMPLATE = join(process.cwd(), '../../infra/storage/cors.template.json');

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};

/**
 * A production build of the app in a folder of its own, so that what is served is this source
 * with an installation's settings, never a leftover `dist`.
 */
export async function buildApp(): Promise<{ dir: string; remove(): Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'pm-web-edge-'));
  await promisify(execFile)('pnpm', ['exec', 'vite', 'build', '--outDir', dir, '--emptyOutDir'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      VITE_API_BASE_PATH: '/api',
      VITE_DEPLOYMENT_PROFILE: 'local',
    },
    maxBuffer: 16 * 1024 * 1024,
  });
  return { dir, remove: () => rm(dir, { recursive: true, force: true }) };
}

export interface Server {
  readonly origin: string;
  close(): Promise<void>;
}

async function listen(
  handle: (request: IncomingMessage, response: ServerResponse) => Promise<void> | void,
): Promise<Server> {
  const server = createServer((request, response) => {
    Promise.resolve(handle(request, response)).catch((error: unknown) => {
      response.writeHead(500).end(String(error));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          resolve();
        });
        server.closeAllConnections();
      }),
  };
}

/** The policy as Caddy sends it, with the storage origin filled in as Caddy fills it. */
export async function contentSecurityPolicy(storageOrigin: string): Promise<string> {
  const match = /Content-Security-Policy "([^"]+)"/.exec(await readFile(CADDYFILE, 'utf8'));
  if (!match?.[1]) throw new Error(`No content security policy in ${CADDYFILE}`);
  return match[1].replace('{$STORAGE_PUBLIC_ORIGIN}', storageOrigin);
}

export function startEdge(dir: string, policy: string): Promise<Server> {
  return listen(async (request, response) => {
    const path = normalize(new URL(request.url ?? '/', 'http://edge').pathname);
    const isFile = extname(path) !== '';
    const body = await readFile(join(dir, isFile ? path : 'index.html'));
    response
      .writeHead(200, {
        'content-type': TYPES[isFile ? extname(path) : '.html'] ?? 'application/octet-stream',
        'content-security-policy': policy,
        'x-content-type-options': 'nosniff',
      })
      .end(body);
  });
}

export interface Storage extends Server {
  /** Only a link carrying this token is served. */
  token: string;
  /** The tokens of the reads that were served, in order. */
  readonly served: string[];
  /** The size of each file the browser uploaded. */
  readonly uploaded: number[];
}

interface CorsRule {
  readonly AllowedMethods: readonly string[];
  readonly AllowedHeaders: readonly string[];
  readonly ExposeHeaders: readonly string[];
}

/**
 * Serves one file with ranges, and takes uploads, under the CORS rule an installation gives its
 * bucket (infra/storage/cors.template.json), so that a browser refuses here what it would there.
 */
export async function startStorage(file: () => Buffer): Promise<Storage> {
  const storage = { token: '1', served: [] as string[], uploaded: [] as number[] };
  const template = JSON.parse(await readFile(CORS_TEMPLATE, 'utf8')) as { CORSRules: CorsRule[] };
  const [rule] = template.CORSRules;
  if (!rule) throw new Error(`No CORS rule in ${CORS_TEMPLATE}`);
  const server = await listen((request, response) => {
    const headers = {
      'access-control-allow-origin': request.headers.origin ?? '',
      'access-control-expose-headers': rule.ExposeHeaders.join(', '),
    };
    if (request.method === 'OPTIONS') {
      response
        .writeHead(204, {
          ...headers,
          'access-control-allow-methods': rule.AllowedMethods.join(', '),
          'access-control-allow-headers': rule.AllowedHeaders.join(', '),
        })
        .end();
      return;
    }
    if (request.method === 'PUT') {
      let size = 0;
      request.on('data', (chunk: Buffer) => {
        size += chunk.length;
      });
      request.on('end', () => {
        storage.uploaded.push(size);
        response.writeHead(200, headers).end();
      });
      return;
    }
    const token = new URL(request.url ?? '/', 'http://storage').searchParams.get('t') ?? '';
    if (token !== storage.token) {
      response.writeHead(403, headers).end();
      return;
    }
    storage.served.push(token);
    const body = file();
    // As object storage does: one tag per content.
    const etag = `"${String(body.length)}"`;
    const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '');
    if (!range) {
      response.writeHead(200, { ...headers, 'content-type': 'application/pdf' }).end(body);
      return;
    }
    const from = Number(range[1]);
    const to = Math.min(Number(range[2]), body.length - 1);
    response
      .writeHead(206, {
        ...headers,
        'content-type': 'application/pdf',
        etag,
        'content-range': `bytes ${String(from)}-${String(to)}/${String(body.length)}`,
      })
      .end(body.subarray(from, to + 1));
  });
  return Object.assign(storage, server);
}
