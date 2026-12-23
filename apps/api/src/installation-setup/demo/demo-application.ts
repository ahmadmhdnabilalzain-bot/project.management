/**
 * The application as the API wires it, without listening and without browser sign-in: the seeds
 * call services, and nothing here needs the session store to be up.
 */
import 'reflect-metadata';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../app.module.js';
import type { AppConfig } from '../../config/index.js';

export function openDemoApplication(config: AppConfig): Promise<INestApplicationContext> {
  // No options: a start-up failure then ends the command with its log line, as in the API.
  return NestFactory.createApplicationContext(AppModule.register({ ...config, auth: null }));
}
