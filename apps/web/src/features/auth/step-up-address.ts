import type { StepUpLevel } from './step-up-requests';
import { sanitizeReturnTo } from './return-to';

/** The mark the server adds to the page a failed step-up goes back to. */
const MARK = 'step_up';
const LEVEL_KEY = 'pm.stepUpLevel';

export function hasFailedMark(location: string): boolean {
  return new URL(location, 'http://x.invalid').searchParams.get(MARK) === 'failed';
}

/** The page itself, as a place to come back to: without the mark of an earlier failure. */
export function withoutMark(location: string): string {
  const url = new URL(sanitizeReturnTo(location), 'http://x.invalid');
  url.searchParams.delete(MARK);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Kept across the trip to the provider, so that "try again" asks for what was asked before. */
export function rememberLevel(storage: Storage, level: StepUpLevel): void {
  try {
    storage.setItem(LEVEL_KEY, level);
  } catch {
    // A blocked storage only means that trying again asks for the ordinary level.
  }
}

export function rememberedLevel(storage: Storage): StepUpLevel {
  try {
    return storage.getItem(LEVEL_KEY) === 'pm-mfa' ? 'pm-mfa' : 'pm-password';
  } catch {
    return 'pm-password';
  }
}
