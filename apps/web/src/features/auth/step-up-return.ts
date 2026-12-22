import { sanitizeReturnTo } from './return-to';

/** Where a step-up started: a failed one comes back without it. */
const KEY = 'pm.stepup.returnTo';

export function rememberStepUpPage(storage: Storage, returnTo: string): void {
  storage.setItem(KEY, returnTo);
}

export function stepUpPage(storage: Storage): string {
  return sanitizeReturnTo(storage.getItem(KEY));
}
