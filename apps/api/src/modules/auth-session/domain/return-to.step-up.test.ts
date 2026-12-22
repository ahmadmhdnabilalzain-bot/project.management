import { describe, expect, it } from 'vitest';
import { stepUpFailedLocation } from './return-to.js';

describe('where a failed step-up goes back to', () => {
  it.each([
    ['/sign/1', '/sign/1?step_up=failed'],
    ['/sign?tab=2#top', '/sign?tab=2&step_up=failed#top'],
    ['/', '/?step_up=failed'],
    // Resolving the dots must not turn a path into another host.
    ['/.//other.example/x', '/?step_up=failed'],
    ['/a/..//other.example', '/?step_up=failed'],
  ])('adds the mark to %s', (returnTo, location) => {
    expect(stepUpFailedLocation(returnTo)).toBe(location);
  });
});
