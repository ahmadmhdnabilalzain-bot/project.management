import type { IncomingMessage } from 'node:http';
import fastifySwagger from '@fastify/swagger';
import fastifySwaggerUi from '@fastify/swagger-ui';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { AppConfig } from '../config/index.js';
import { OpenApiService } from '../modules/openapi/openapi.service.js';
import { runWithRequestContext } from '../platform/context/request-context.js';
import { REQUEST_ID_HEADER, resolveRequestId } from '../platform/http/request-id.js';

/** Largest request body accepted (Standards §11: bound every payload). */
const BODY_LIMIT_BYTES = 1_048_576;
const REQUEST_TIMEOUT_MS = 30_000;

export function createFastifyAdapter(): FastifyAdapter {
  return new FastifyAdapter({
    genReqId: (request: IncomingMessage) => resolveRequestId(request),
    bodyLimit: BODY_LIMIT_BYTES,
    requestTimeout: REQUEST_TIMEOUT_MS,
  });
}

/**
 * HTTP concerns shared by production and tests: echo the request id, open the
 * per-request logging context, and serve Swagger UI outside production.
 * Call before `app.init()`.
 */
export async function configureHttpApp(
  app: NestFastifyApplication,
  config: AppConfig,
): Promise<void> {
  const fastify = app.getHttpAdapter().getInstance();

  fastify.addHook('onRequest', (request, reply, done) => {
    void reply.header(REQUEST_ID_HEADER, request.id);
    // Calling `done` inside `run` makes everything after this hook share the context.
    runWithRequestContext({ requestId: request.id }, done);
  });

  if (config.swaggerUiEnabled) {
    const { document } = app.get(OpenApiService);
    // @fastify/swagger types its `document` against `openapi-types`; our document is
    // validated by @pm/contracts, so the cast is confined to this one seam.
    await app.register(fastifySwagger, {
      mode: 'static',
      specification: { document: document as never },
    });
    await app.register(fastifySwaggerUi, { routePrefix: '/docs' });
  }
}
