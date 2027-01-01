import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('the reader worker', () => {
  const start = async () => {
    const scope = {
      location: { origin: 'https://app.example' },
      postMessage: vi.fn(),
      onmessage: null as ((event: unknown) => void) | null,
    };
    vi.stubGlobal('self', scope);
    await import('./reader.worker');
    return scope;
  };
  const job = { kind: 'dxf', file: { size: 1, text: () => Promise.reject(new Error('gone')) } };

  it('answers the page that started it, whose messages carry no origin', async () => {
    const scope = await start();

    scope.onmessage?.({ origin: '', data: job });

    await vi.waitFor(() => {
      expect(scope.postMessage).toHaveBeenCalledWith({ failed: true });
    });
  });

  it('takes no message from another origin', async () => {
    const scope = await start();

    scope.onmessage?.({ origin: 'https://other.example', data: job });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(scope.postMessage).not.toHaveBeenCalled();
  });
});
