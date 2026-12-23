import { describe, expect, it, vi } from 'vitest';
import {
  cameByHand,
  clearSignInMark,
  markSentToSignIn,
  wasJustSentToSignIn,
} from './redirect-guard';

describe('the sign-in loop guard', () => {
  it('sees a sign-in started a moment ago, not one started long before or cleared since', () => {
    const storage = window.sessionStorage;
    storage.clear();
    expect(wasJustSentToSignIn(storage, 50_000)).toBe(false);

    markSentToSignIn(storage, 50_000);
    expect(wasJustSentToSignIn(storage, 59_999)).toBe(true);
    expect(wasJustSentToSignIn(storage, 60_000)).toBe(false);

    clearSignInMark(storage);
    expect(wasJustSentToSignIn(storage, 50_001)).toBe(false);
  });

  it.each([
    ['back_forward', true],
    ['reload', true],
    ['navigate', false],
    [undefined, false],
  ])('takes a page reached by %s for the act of a person: %s', (type, byHand) => {
    const performance = {
      getEntriesByType: vi.fn().mockReturnValue(type === undefined ? [] : [{ type }]),
    } as unknown as Performance;
    expect(cameByHand(performance)).toBe(byHand);
  });
});
