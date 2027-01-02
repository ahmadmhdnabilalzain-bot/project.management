import { describe, expect, it, vi } from 'vitest';
import { cameraStep, oneAsk } from './camera';

const permission = (granted: boolean, canAskAgain: boolean) => ({ granted, canAskAgain });

describe('what the code scanner does with the camera permission', () => {
  it('waits until the phone has said how things stand', () => {
    expect(cameraStep(null, false)).toBe('wait');
  });

  it('scans once the camera is allowed', () => {
    expect(cameraStep(permission(true, true), false)).toBe('scan');
  });

  it('asks while the person has not answered', () => {
    expect(cameraStep(permission(false, true), false)).toBe('ask');
  });

  // Android still allows a second question after the first refusal: it is the person's to start.
  it('after a refusal shows why, and leaves asking again to the person', () => {
    expect(cameraStep(permission(false, true), true)).toBe('refused');
  });

  it('says that only the settings can allow it once the phone asks no more', () => {
    expect(cameraStep(permission(false, false), true)).toBe('blocked');
    expect(cameraStep(permission(false, false), false)).toBe('blocked');
  });
});

describe('asking for the camera by itself', () => {
  it('asks one time, however often the screen comes round to it', () => {
    const request = vi.fn(() => Promise.resolve());
    const ask = oneAsk(vi.fn());

    ask(request);
    ask(request);

    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['answered', () => Promise.resolve()],
    ['failed', () => Promise.reject(new Error('no camera service'))],
  ])(
    'says when the question has %s, so that the screen shows where it stands',
    async (_, request) => {
      const answered = vi.fn();

      oneAsk(answered)(request);

      await vi.waitFor(() => {
        expect(answered).toHaveBeenCalledTimes(1);
      });
    },
  );
});
