/**
 * The party a person picked on the sign-in page. It stays in this tab, is never sent to the
 * server, and is read once after sign-in to say that the account belongs to another portal.
 */
import { describeError, logger } from '../../observability/logger';
import { PORTALS, type Portal } from './portal';

const KEY = 'pm.portal-choice';

/** Storage may be blocked by the browser. The choice is only a courtesy: never break sign-in. */
function attempt<T>(action: () => T, fallback: T): T {
  try {
    return action();
  } catch (error) {
    logger.warn('The portal choice could not be kept.', describeError(error));
    return fallback;
  }
}

export function keepPortalChoice(storage: Storage, portal: Portal): void {
  attempt(() => {
    storage.setItem(KEY, portal);
  }, undefined);
}

export function portalChoice(storage: Storage): Portal | undefined {
  const kept = attempt(() => storage.getItem(KEY), null);
  return PORTALS.find((portal) => portal === kept);
}

export function forgetPortalChoice(storage: Storage): void {
  attempt(() => {
    storage.removeItem(KEY);
  }, undefined);
}
