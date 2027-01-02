/** What the delivery controllers share: the caller, the route's right and a versioned write. */
import type { Delivery } from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
  type ResourceResolver,
} from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import type { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { type DeliveryCaller, deliveryResource } from './delivery.access.js';
import { deliveryForbidden } from './delivery.errors.js';
import type { DeliveryChange, DeliveryService } from './delivery.service.js';

export const idPipe = new ZodValidationPipe(z.uuid());

/** The route asks the right anywhere in the project; the service narrows to the delivery. */
const deliveryRoute: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const projectId = z.uuid().safeParse((request.params as { projectId?: unknown }).projectId);
  return principal === undefined || !projectId.success
    ? undefined
    : deliveryResource(principal, projectId.data);
};
export const requires = (permission: Permission) => RequirePermission(permission, deliveryRoute);

export function callerOf(request: FastifyRequest, projectId: string) {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  // The guard answers 401 first; this only protects a route wired without it.
  if (principal === undefined || scope === undefined) throw deliveryForbidden();
  const caller: DeliveryCaller = { principal, projectId };
  return { caller, scope };
}

export function tagged(reply: FastifyReply, delivery: Delivery): Delivery {
  reply.header('etag', formatRowVersionEtag(delivery.rowVersion));
  return delivery;
}

export interface DeliveryRequest {
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
  readonly projectId: string;
  readonly deliveryId: string;
}

export type DeliveryWrite = (
  tx: TenantTransaction,
  at: { readonly caller: DeliveryCaller; readonly change: DeliveryChange },
) => Promise<void>;

/** A write to one delivery at the version the caller read, answered with what it became. */
export async function changeDelivery(
  database: Database,
  service: Pick<DeliveryService, 'get'>,
  { request, reply, projectId, deliveryId }: DeliveryRequest,
  write: DeliveryWrite,
): Promise<Delivery> {
  const { caller, scope } = callerOf(request, projectId);
  const expectedRowVersion = parseIfMatch(request.headers['if-match']);
  const delivery = await database.withScope(scope, async (tx) => {
    await write(tx, { caller, change: { id: deliveryId, expectedRowVersion } });
    return service.get(tx, caller, deliveryId);
  });
  return tagged(reply, delivery);
}
