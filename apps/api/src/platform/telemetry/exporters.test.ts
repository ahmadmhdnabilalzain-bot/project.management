import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SpanStatusCode } from '@opentelemetry/api';
import { SimpleSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../config/index.js';
import { createSpanExporter } from './exporters.js';
import { ScrubbingSpanExporter } from './span-scrubber.js';

const base = {
  DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
  DEPLOYMENT_PROFILE: 'local',
} as const;

let server: Server | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
});

interface Received {
  readonly bodies: Buffer[];
  readonly headers: Record<string, string | string[] | undefined>[];
  readonly url: string[];
}

async function collector(): Promise<{ endpoint: string; received: Received }> {
  const received: Received = { bodies: [], headers: [], url: [] };
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      received.bodies.push(Buffer.concat(chunks));
      received.headers.push(request.headers);
      received.url.push(request.url ?? '');
      response.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    });
  });
  const listening = server;
  await new Promise<void>((resolve) => listening.listen(0, '127.0.0.1', resolve));
  const { port } = listening.address() as AddressInfo;
  return { endpoint: `http://127.0.0.1:${String(port)}`, received };
}

async function sendCanarySpan(environment: Record<string, string>): Promise<Received> {
  const { endpoint, received } = await collector();
  const config = loadConfig({
    ...base,
    TELEMETRY_MODE: 'otlp',
    OTEL_EXPORTER_OTLP_ENDPOINT: endpoint,
    ...environment,
  });
  const provider = new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter: createSpanExporter(config.telemetry) })],
  });
  const span = provider.getTracer('t').startSpan('GET /v1/projects/{projectId}', {
    attributes: {
      'http.route': '/v1/projects/{projectId}',
      'url.full': 'https://files.example.test/o?X-Amz-Signature=CANARYwire',
      'db.query.text': 'select CANARYsql',
      'error.type': 'Bearer CANARYbearer0123456789',
    },
  });
  span.setStatus({ code: SpanStatusCode.ERROR, message: 'CANARYstatus' });
  span.end();
  await provider.forceFlush();
  await provider.shutdown();
  return received;
}

describe('OTLP export (ADR-0018 O3, T1)', () => {
  it.each([
    ['http/protobuf', 'application/x-protobuf'],
    ['http/json', 'application/json'],
  ])('sends only scrubbed spans on the wire over %s', async (protocol, contentType) => {
    const received = await sendCanarySpan({
      OTEL_EXPORTER_OTLP_PROTOCOL: protocol,
      OTEL_EXPORTER_OTLP_HEADERS: 'x-collector-token=abc123',
    });
    expect(received.bodies).toHaveLength(1);
    const wire = received.bodies[0]?.toString('latin1') ?? '';
    expect(wire).toContain('/v1/projects/{projectId}');
    for (const marker of ['CANARY', 'X-Amz', 'select ']) {
      expect(wire).not.toContain(marker);
    }
    expect(received.url[0]).toBe('/v1/traces');
    expect(received.headers[0]?.['content-type']).toContain(contentType);
    expect(received.headers[0]?.['x-collector-token']).toBe('abc123');
  });

  it('always wraps the exporter in the scrubbing wrapper', () => {
    const otlp = loadConfig({
      ...base,
      TELEMETRY_MODE: 'otlp',
      OTEL_EXPORTER_OTLP_ENDPOINT: 'https://collector.example.test',
    });
    const console = loadConfig({ ...base, TELEMETRY_MODE: 'console' });
    expect(createSpanExporter(otlp.telemetry)).toBeInstanceOf(ScrubbingSpanExporter);
    expect(createSpanExporter(console.telemetry)).toBeInstanceOf(ScrubbingSpanExporter);
  });
});
