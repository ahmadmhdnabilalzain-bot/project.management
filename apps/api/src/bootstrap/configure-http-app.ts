import type { IncomingMessage } from 'node:http';
import fastifyHelmet from '@fastify/helmet';
import fastifySwagger from '@fastify/swagger';
import fastifySwaggerUi from '@fastify/swagger-ui';
import { UnknownElementException } from '@nestjs/core/errors/exceptions/unknown-element.exception.js';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { AppConfig } from '../config/index.js';
import { INGEST_BODY_LIMIT_BYTES } from '../modules/attendance-devices/ingest.schema.js';
import {
  BOQ_BODY_LIMIT_BYTES,
  BOQ_ITEMS_PATH,
} from '../modules/tendering/package/package.contract.js';
import { PRINCIPAL_SOURCE, type PrincipalSource } from '../platform/authz/principal-source.js';
import { requireSignedInBeforeBody } from '../platform/authz/signed-in-before-body.js';
import { registerRouteBodyLimits } from '../platform/http/route-body-limits.js';
import { OpenApiService } from '../modules/openapi/openapi.service.js';
import { runWithRequestContext } from '../platform/context/request-context.js';
import { API_PREFIX } from '../platform/http/api-prefix.js';
import { registerRawJsonRoutes } from '../platform/http/raw-body.js';
import { REQUEST_ID_HEADER, resolveRequestId } from '../platform/http/request-id.js';
import { createFastifyOtel } from '../platform/telemetry/instrumentations.js';

/** Largest request body accepted (Standards §11: bound every payload). */
const BODY_LIMIT_BYTES = 1_048_576;
const REQUEST_TIMEOUT_MS = 30_000;
/** Routes that take a signed JSON body as raw bytes. Keep in step with the device attendance contract. */
const DEVICE_INGEST_PATHS = ['/v1/attendance-ingest', '/v1/attendance-quarantine-ingest'] as const;

/**
 * `false` ignores X-Forwarded-For entirely. Otherwise trust exactly `hops`
 * proxies counted from the socket, so `request.ip` is the address the nearest
 * untrusted party presented (the last entry the trusted proxy appended).
 *
 * Fastify 5 fails closed for a plain numeric `trustProxy` (it cannot vouch for the
 * immediate peer), so the hop count is expressed as a function. That means the
 * network must only let the load balancer reach this process: with hops >= 1 a
 * client that connects directly could otherwise forge X-Forwarded-For.
 */
function trustProxyFor(hops: number): false | ((address: string, hop: number) => boolean) {
  return hops === 0 ? false : (_address, hop) => hop < hops;
}

export function createFastifyAdapter(config: Pick<AppConfig, 'trustProxyHops'>): FastifyAdapter {
  return new FastifyAdapter({
    trustProxy: trustProxyFor(config.trustProxyHops),
    genReqId: (request: IncomingMessage) => resolveRequestId(request),
    bodyLimit: BODY_LIMIT_BYTES,
    requestTimeout: REQUEST_TIMEOUT_MS,
  });
}

/** The session source when this app has one; looked up per request, after `app.init()`. */
function principalSourceOf(app: NestFastifyApplication): PrincipalSource | undefined {
  try {
    return app.get<PrincipalSource>(PRINCIPAL_SOURCE, { strict: false });
  } catch (error) {
    if (error instanceof UnknownElementException) return undefined;
    throw error;
  }
}

/**
 * HTTP concerns shared by production and tests: echo the request id, open the
 * per-request logging context, set security headers, and serve Swagger UI
 * in the `local` profile.
 * Call before `app.init()`.
 */
export async function configureHttpApp(
  app: NestFastifyApplication,
  config: AppConfig,
): Promise<void> {
  // One path everywhere (conventions §1.1): every route the API serves, probes and the
  // OpenAPI document included, lives under /api, so every hop forwards the path unchanged.
  app.setGlobalPrefix(API_PREFIX);
  const fastify = app.getHttpAdapter().getInstance();
  registerRouteBodyLimits(
    fastify,
    { [`/${API_PREFIX}${BOQ_ITEMS_PATH}`]: BOQ_BODY_LIMIT_BYTES },
    (request) => requireSignedInBeforeBody(principalSourceOf(app), request),
  );
  // Signed device messages are read as raw bytes and parsed once by the handler (device attendance).
  registerRawJsonRoutes(
    fastify,
    DEVICE_INGEST_PATHS.map((path) => `/${API_PREFIX}${path}`),
    INGEST_BODY_LIMIT_BYTES,
  );

  fastify.addHook('onRequest', (request, reply, done) => {
    void reply.header(REQUEST_ID_HEADER, request.id);
    // Calling `done` inside `run` makes everything after this hook share the context.
    runWithRequestContext({ requestId: request.id, clientIp: request.ip }, done);
  });

  // Route spans (ADR-0018 O2). Must come before the routes, which Nest registers at `init`.
  if (config.telemetry.mode !== 'off') {
    await app.register(createFastifyOtel().plugin());
  }

  // A JSON API renders nothing, so the policy is as strict as it gets: no
  // resource may load and nothing may frame a response. Everything else keeps
  // helmet's secure defaults (nosniff, HSTS, no x-powered-by, ...).
  await app.register(fastifyHelmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    },
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'no-referrer' },
  });

  if (config.swaggerUiEnabled) {
    const { document } = app.get(OpenApiService);
    // @fastify/swagger types its `document` against `openapi-types`; our document is
    // validated by @pm/contracts, so the cast is confined to this one seam.
    await app.register(fastifySwagger, {
      mode: 'static',
      specification: { document: document as never },
    });
    // Swagger UI needs scripts and styles to render, so its own routes (and only
    // those) replace the strict policy with the plugin's CSP. This block runs only
    // in the `local` profile; elsewhere /api/docs does not exist.
    await app.register(fastifySwaggerUi, { routePrefix: `/${API_PREFIX}/docs`, staticCSP: true });
  }
}
