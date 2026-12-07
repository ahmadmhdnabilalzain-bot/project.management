import type { FastifyRequest } from 'fastify';

/**
 * The JSON body bytes exactly as received. Nest keeps them on `request.rawBody` when the app is
 * created with `rawBody: true` (`createApp`). A route that signs or hashes the body (the device
 * attendance ingest) needs the bytes as sent, not a re-serialised object.
 */
export function getRawBody(request: FastifyRequest): Buffer | null {
  const { rawBody } = request as FastifyRequest & { rawBody?: Buffer };
  return rawBody ?? null;
}
