/** A collector that is down or hangs must not turn a clean stop into a crash (ADR-0018 O3, T9). */
import 'reflect-metadata';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { context, metrics, propagation, trace } from '@opentelemetry/api';
import { pino } from 'pino';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../config/index.js';
import { stopOnSignals } from '../../processes/process-runtime.js';
import { shutdownTelemetry, startTelemetry } from './start-telemetry.js';

const TOKEN = 'canary-collector-token';
/** The bound on the final flush, plus room for a slow machine. */
const WITHIN_MS = 7_000;

let server: Server | undefined;

afterEach(async () => {
  await shutdownTelemetry().catch(() => undefined);
  server?.closeAllConnections();
  server?.close();
  server = undefined;
  trace.disable();
  metrics.disable();
  context.disable();
  propagation.disable();
  vi.restoreAllMocks();
});

/** A collector that refuses every batch, or one that never answers. */
async function collector(kind: 'fails' | 'hangs'): Promise<string> {
  const listening = createServer((request, response) => {
    request.resume();
    if (kind === 'fails') {
      response.writeHead(400).end();
    }
  });
  server = listening;
  await new Promise<void>((resolve) => listening.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${String((listening.address() as AddressInfo).port)}`;
}

async function startWith(kind: 'fails' | 'hangs') {
  const endpoint = await collector(kind);
  const warnings: string[] = [];
  vi.spyOn(process, 'emitWarning').mockImplementation((warning) => {
    warnings.push(String(warning));
  });
  startTelemetry(
    loadConfig({
      DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
      DEPLOYMENT_PROFILE: 'local',
      TELEMETRY_MODE: 'otlp',
      OTEL_EXPORTER_OTLP_ENDPOINT: endpoint,
      OTEL_EXPORTER_OTLP_HEADERS: `x-collector-token=${TOKEN}`,
    }),
  );
  trace.getTracer('t').startSpan('GET /healthz').end();
  metrics.getMeter('pm.telemetry').createCounter('pm.telemetry.export_failures').add(1, {
    'pm.telemetry.signal': 'log',
  });
  return warnings;
}

function expectQuietReport(warnings: string[]): void {
  const reports = warnings.filter((text) => text.startsWith('telemetry shutdown failed'));
  expect(reports.filter((text) => text.includes('(trace,'))).toHaveLength(1);
  expect(reports.filter((text) => text.includes('(metric,'))).toHaveLength(1);
  expect(reports.join('\n')).not.toContain(TOKEN);
  expect(reports.join('\n')).not.toContain('127.0.0.1');
}

describe.each(['fails', 'hangs'] as const)('a stop while the collector %s', (kind) => {
  it('ends in time as a clean stop, and says so once per signal', async () => {
    const warnings = await startWith(kind);
    const exit = vi.fn();
    const signals = new Map<string, (signal: NodeJS.Signals) => void>();
    stopOnSignals(
      {
        healthPort: 0,
        installationCheck: null,
        stop: async () => {
          await shutdownTelemetry();
          return true;
        },
      },
      {
        timeoutMs: 25_000,
        logger: pino({ level: 'silent' }),
        host: {
          on: (signal: string, listener: (signal: NodeJS.Signals) => void) => {
            signals.set(signal, listener);
          },
          exit,
        } as never,
      },
    );
    signals.get('SIGTERM')?.('SIGTERM');
    await vi.waitFor(
      () => {
        expect(exit).toHaveBeenCalledWith(0);
      },
      { timeout: WITHIN_MS, interval: 50 },
    );
    expect(exit).toHaveBeenCalledTimes(1);
    expectQuietReport(warnings);
  }, 20_000);

  it('lets the API shutdown hooks after it run', async () => {
    await startWith(kind);
    const later = vi.fn();
    @Injectable()
    class Later implements OnApplicationShutdown {
      onApplicationShutdown(): void {
        later();
      }
    }
    @Module({ providers: [Later] })
    class LaterModule {}
    const app = await NestFactory.create<NestFastifyApplication>(
      LaterModule,
      new FastifyAdapter(),
      // Nest declares its options as a class but only reads fields from it.
      // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
      { logger: false, abortOnError: false },
    );
    app.getHttpAdapter().getInstance().addHook('onClose', shutdownTelemetry);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    await app.close();
    expect(later).toHaveBeenCalledTimes(1);
  }, 20_000);
});
