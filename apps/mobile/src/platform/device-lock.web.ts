import type { DeviceLock } from '../core/screen-lock';

/**
 * For the walk in a browser only, which is never deployed: a browser has no screen lock to ask for.
 * A dialog stands where the phone's own would, so that the locked screen can be seen and walked.
 */
export const deviceLock: DeviceLock = {
  isSet: () => Promise.resolve(true),
  ask: (prompt) => Promise.resolve(window.confirm(prompt)),
};
