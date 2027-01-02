import { SetMetadata } from '@nestjs/common';

export const BIDDER_ROUTE_KEY = 'authz:bidder-route';

/**
 * What a bidder may write, each under its permission key. The list is the ceiling of a bidder
 * (design `tender.md` 7.2): a route can name nothing else.
 */
export type BidderWrite =
  'tender_invitation:edit' | 'tender_bid:edit' | 'tender_bid:submit' | 'tender_bid:withdraw';

/**
 * For a route of an invited company (design `tender.md` 7.2). Its principal holds no seat and no
 * role: the handler reads with `withBidderScope`, where the grants of `pm_bidder` are the whole
 * list of what it can reach, or with the caller's own company. Method level only.
 */
export function BidderRoute(write?: BidderWrite): MethodDecorator {
  return SetMetadata(BIDDER_ROUTE_KEY, write ?? true);
}
