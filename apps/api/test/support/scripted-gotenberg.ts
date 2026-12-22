/** A scripted stand-in for the render instance: each route answers what a test tells it to. */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export type Handler = (request: IncomingMessage, response: ServerResponse) => void;

export const remediated = {
  'gotenberg-remediation-residual': '0',
  'gotenberg-remediation-rolled-back': '0',
};

export const respond =
  (status: number, body: Buffer | string = '', headers: Record<string, string> = {}): Handler =>
  (_request, response) => {
    response.writeHead(status, { 'gotenberg-version': '9.14.0', ...headers });
    response.end(body);
  };

export const compliant = respond(200, JSON.stringify({ 'document.pdf': { compliant: true } }));

export interface SeenRequest {
  readonly url: string;
  readonly headers: IncomingMessage['headers'];
  readonly body: string;
}

export interface ScriptedGotenberg {
  readonly url: URL;
  convert: Handler;
  validate: Handler;
  readonly seen: SeenRequest[];
  close(): void;
}

export async function startScriptedGotenberg(): Promise<ScriptedGotenberg> {
  const seen: SeenRequest[] = [];
  const server = createServer((incoming, response) => {
    const chunks: Buffer[] = [];
    incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
    incoming.on('end', () => {
      seen.push({
        url: incoming.url ?? '',
        headers: incoming.headers,
        body: Buffer.concat(chunks).toString('latin1'),
      });
      (incoming.url?.endsWith('validate') ? script.validate : script.convert)(incoming, response);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const script: ScriptedGotenberg = {
    url: new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`),
    convert: respond(500),
    validate: compliant,
    seen,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
  return script;
}
