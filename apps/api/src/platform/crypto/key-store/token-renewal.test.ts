import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renewTokenPeriodically } from './token-renewal.js';

describe('renewTokenPeriodically', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renews at once and then on every turn, reports failures and stops', async () => {
    const failure = new Error('sealed');
    const renewToken = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValue(failure);
    const onFailure = vi.fn();

    const stop = renewTokenPeriodically({ renewToken }, onFailure, 1000);
    expect(renewToken).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(renewToken).toHaveBeenCalledTimes(3);
    expect(onFailure).toHaveBeenCalledWith(failure);

    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(renewToken).toHaveBeenCalledTimes(3);
  });
});
