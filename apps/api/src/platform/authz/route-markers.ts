import 'reflect-metadata';
import { AUTHORISED_IN_SERVICE_KEY } from './authorised-in-service.decorator.js';
import { IS_PUBLIC_KEY } from './public.decorator.js';
import { OWN_DATA_KEY } from './require-own-data.decorator.js';
import { REQUIRE_PERMISSION_KEY, TAKES_A_COPY_KEY } from './require-permission.decorator.js';
import { STEP_UP_KEY } from './step-up.js';

/**
 * A route its service authorises carries that marker and no other: any second one would either
 * be ignored or skip a check the guard runs for it (the suspended-read audit of a copy, step-up).
 */
const OTHER_MARKERS = [
  [IS_PUBLIC_KEY, 'a public marker'],
  [REQUIRE_PERMISSION_KEY, 'a permission'],
  [OWN_DATA_KEY, 'an own-data permission'],
  [TAKES_A_COPY_KEY, 'a takes-a-copy marker'],
  // Only the service knows who may act, so it asks `StepUpCheck` itself.
  [STEP_UP_KEY, 'a step-up'],
] as const;

/** Why the markers of a route contradict each other, or null. Reads the handler and its class. */
export function conflictingRouteMarkers(handler: object, controller: object): string | null {
  if (Reflect.getMetadata(AUTHORISED_IN_SERVICE_KEY, handler) !== true) {
    return null;
  }
  const others = OTHER_MARKERS.filter(
    ([key]) =>
      Reflect.getMetadata(key, handler) !== undefined ||
      Reflect.getMetadata(key, controller) !== undefined,
  ).map(([, name]) => name);
  return others.length === 0
    ? null
    : `A route its service authorises also carries ${others.join(', ')}.`;
}
