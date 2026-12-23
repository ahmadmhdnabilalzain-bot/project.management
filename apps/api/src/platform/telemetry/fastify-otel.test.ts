import 'reflect-metadata';
import { Controller, Get, Module, Param } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { context, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureHttpApp, createFastifyAdapter } from '../../bootstrap/configure-http-app.js';
import { loadConfig } from '../../config/index.js';
import { ScrubbingSpanExporter } from './span-scrubber.js';

@Controller('things')
class ThingsController {
  @Get(':id')
  find(@Param('id') id: string) {
    return { id };
  }
}

@Module({ controllers: [ThingsController] })
class ThingsModule {}

const loaded = loadConfig({
  DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
  DEPLOYMENT_PROFILE: 'local',
  TELEMETRY_MODE: 'console',
});
// This module has no OpenAPI provider, so Swagger UI is off.
const config = { ...loaded, swaggerUiEnabled: false };

let app: NestFastifyApplication | undefined;
let memory: InMemorySpanExporter;

beforeEach(() => {
  memory = new InMemorySpanExporter();
  const provider = new TracerProvider({
    spanProcessors: [new SimpleSpanProcessor({ exporter: new ScrubbingSpanExporter(memory) })],
  });
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  trace.setGlobalTracerProvider(provider);
});

afterEach(async () => {
  await app?.close();
  app = undefined;
  trace.disable();
  context.disable();
});

async function start(): Promise<NestFastifyApplication> {
  const created = await NestFactory.create<NestFastifyApplication>(
    ThingsModule,
    createFastifyAdapter(config),
    // Nest declares its options as a class but only reads fields from it.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
    { logger: false, abortOnError: false },
  );
  await configureHttpApp(created, config);
  await created.init();
  await created.getHttpAdapter().getInstance().ready();
  return created;
}

describe('@fastify/otel on the Nest Fastify adapter (ADR-0018 slice 2 spike)', () => {
  it('registers before the routes and records the route template, not the raw path', async () => {
    app = await start();
    const response = await app.inject({ method: 'GET', url: '/api/things/CANARY-id-42' });
    expect(response.statusCode).toBe(200);
    const spans = memory.getFinishedSpans();
    expect(spans.length).toBeGreaterThan(0);
    const exported = JSON.stringify(spans.map((s) => ({ name: s.name, attributes: s.attributes })));
    expect(exported).not.toContain('CANARY');
    const routes = spans.map((s) => s.attributes['http.route']).filter(Boolean);
    expect(routes).toContain('/api/things/:id');
  });

  it('names its spans from the closed list, not all alike', async () => {
    app = await start();
    await app.inject({ method: 'GET', url: '/api/things/CANARY-id-42' });
    await app.inject({ method: 'GET', url: '/api/nowhere/CANARY-id-42' });
    const names = memory
      .getFinishedSpans()
      .filter((span) => span.instrumentationScope.name === '@fastify/otel')
      .map((span) => span.name);
    expect(names).toContain('request');
    expect(names).toContain('handler');
    expect(names).not.toContain('_OTHER unmatched');
    expect(JSON.stringify(names)).not.toMatch(/canary| - /i);
  });

  it('does not trace the probe paths', async () => {
    app = await start();
    await app.inject({ method: 'GET', url: '/api/healthz' });
    expect(memory.getFinishedSpans()).toHaveLength(0);
  });
});
