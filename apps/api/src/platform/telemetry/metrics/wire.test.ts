import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../../config/index.js';
import { createCounter } from './instruments.js';
import { createMetrics } from './meter-provider.js';

let server: Server | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
});

describe('OTLP metric export (ADR-0018 T1)', () => {
  it.each(['http/protobuf', 'http/json'])(
    'sends only scrubbed, registered metrics on the wire over %s',
    async (protocol) => {
      const bodies: Buffer[] = [];
      const urls: string[] = [];
      const listening = createServer((request, response) => {
        const chunks: Buffer[] = [];
        request.on('data', (chunk: Buffer) => chunks.push(chunk));
        request.on('end', () => {
          bodies.push(Buffer.concat(chunks));
          urls.push(request.url ?? '');
          response.writeHead(200, { 'content-type': 'application/json' }).end('{}');
        });
      });
      server = listening;
      await new Promise<void>((resolve) => listening.listen(0, '127.0.0.1', resolve));
      const { port } = listening.address() as AddressInfo;
      const config = loadConfig({
        DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
        DEPLOYMENT_PROFILE: 'local',
        TELEMETRY_MODE: 'otlp',
        OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${String(port)}`,
        OTEL_EXPORTER_OTLP_PROTOCOL: protocol,
      }).telemetry;
      const metrics = createMetrics(config, resourceFromAttributes({ 'service.name': 'api' }));
      const meter = metrics.provider.getMeter('t');
      createCounter(meter, 'pm.email.send.count').add(1, { 'pm.email.outcome': 'accepted' });
      meter
        .createCounter('some.library.counter')
        .add(1, { 'user.email': 'CANARYmetric@example.test' });
      meter
        .createCounter('pm.email.send.count')
        .add(1, { 'pm.email.outcome': 'CANARYoutcome', 'user.id': 'CANARYuser' });
      await metrics.provider.forceFlush();
      await metrics.provider.shutdown();

      expect(urls).toContain('/v1/metrics');
      const wire = bodies.map((body) => body.toString('latin1')).join('');
      expect(wire).toContain('pm.email.send.count');
      for (const marker of ['CANARY', 'some.library.counter']) {
        expect(wire).not.toContain(marker);
      }
    },
  );
});
