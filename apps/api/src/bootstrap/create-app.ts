import { NestFactory } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Logger } from 'nestjs-pino';
import { AppModule } from '../app.module.js';
import type { AppConfig } from '../config/index.js';
import { configureHttpApp, createFastifyAdapter } from './configure-http-app.js';

/** Builds the fully configured application (not yet listening). */
export async function createApp(config: AppConfig): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(config),
    createFastifyAdapter(config),
    // Nest declares its options as a class but only reads fields from it. `rawBody` keeps the exact
    // JSON bytes for routes that verify a signature (device attendance).
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
    { bufferLogs: true, rawBody: true },
  );
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();
  await configureHttpApp(app, config);
  return app;
}
