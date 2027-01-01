import { SetMetadata } from '@nestjs/common';

export const BIDDER_ROUTE_KEY = 'authz:bidder-route';

/**
 * For a route of an invited company (design `tender.md` 7.2). Its principal holds no seat and no
 * role: the handler reads with `withBidderScope`, where the grants of `pm_bidder` are the whole
 * list of what it can reach, or with the caller's own company. Method level only.
 */
export function BidderRoute(): MethodDecorator {
  return SetMetadata(BIDDER_ROUTE_KEY, true);
}
