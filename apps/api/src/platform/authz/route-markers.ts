import 'reflect-metadata';
import { ALLOWED_WHILE_SUSPENDED_KEY } from './allowed-while-suspended.decorator.js';
import { BIDDER_ROUTE_KEY } from './bidder-route.decorator.js';
import { AUTHORISED_IN_SERVICE_KEY } from './authorised-in-service.decorator.js';
import { COMPANY_ROUTE_KEY, REFUSAL_VISIBILITY_KEY } from './company-route.decorator.js';
import { IS_PUBLIC_KEY } from './public.decorator.js';
import { OWN_DATA_KEY } from './require-own-data.decorator.js';
import { REFERENCE_KEY } from './require-reference.decorator.js';
import { REQUIRE_PERMISSION_KEY, TAKES_A_COPY_KEY } from './require-permission.decorator.js';
import { STEP_UP_KEY } from './step-up.js';

/**
 * Every authorisation marker of a route, in one list that a test compares with the keys declared
 * in this folder. A route its service authorises, and a public one, carries that marker and no
 * other: any second one would either be ignored or skip a check the guard runs for it (the
 * suspended-read audit of a copy, step-up).
 */
export const ROUTE_MARKERS: readonly (readonly [key: string, name: string])[] = [
  [IS_PUBLIC_KEY, 'a public marker'],
  [AUTHORISED_IN_SERVICE_KEY, 'an in-service marker'],
  [REQUIRE_PERMISSION_KEY, 'a permission'],
  [OWN_DATA_KEY, 'an own-data permission'],
  [BIDDER_ROUTE_KEY, 'a bidder marker'],
  [REFERENCE_KEY, 'a reference permission'],
  [TAKES_A_COPY_KEY, 'a takes-a-copy marker'],
  [COMPANY_ROUTE_KEY, 'a company marker'],
  [REFUSAL_VISIBILITY_KEY, 'a refusal visibility'],
  [ALLOWED_WHILE_SUSPENDED_KEY, 'an allowed-while-suspended marker'],
  // Only the service knows who may act, so it asks `StepUpCheck` itself.
  [STEP_UP_KEY, 'a step-up'],
];

const carries = (key: string, handler: object, controller: object): boolean =>
  Reflect.getMetadata(key, handler) !== undefined ||
  Reflect.getMetadata(key, controller) !== undefined;

const othersThan = (own: string, handler: object, controller: object): string =>
  ROUTE_MARKERS.filter(([key]) => key !== own && carries(key, handler, controller))
    .map(([, name]) => name)
    .join(', ');

/** Why the markers of a route contradict each other, or null. Reads the handler and its class. */
export function conflictingRouteMarkers(handler: object, controller: object): string | null {
  if (Reflect.getMetadata(AUTHORISED_IN_SERVICE_KEY, handler) === true) {
    const others = othersThan(AUTHORISED_IN_SERVICE_KEY, handler, controller);
    return others === '' ? null : `A route its service authorises also carries ${others}.`;
  }
  if (carries(BIDDER_ROUTE_KEY, handler, controller)) {
    const others = othersThan(BIDDER_ROUTE_KEY, handler, controller);
    return others === '' ? null : `A bidder route also carries ${others}.`;
  }
  // A public route is let through before any other marker is looked at.
  if (!carries(IS_PUBLIC_KEY, handler, controller)) return null;
  const ignored = othersThan(IS_PUBLIC_KEY, handler, controller);
  return ignored === '' ? null : `A public route also carries ${ignored}.`;
}
