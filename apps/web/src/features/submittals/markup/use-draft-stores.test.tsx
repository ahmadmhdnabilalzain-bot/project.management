import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dropPersonalCache } from '../../../api/personal-cache';
import { useDraftStores } from './use-draft-stores';

const mark = {
  page: 1,
  kind: 'rectangle' as const,
  geometry: { rect: [1_000, 1_000, 2_000, 2_000] as [number, number, number, number] },
};
function open(queryClient = new QueryClient()) {
  const call = vi.fn().mockRejectedValue(new Error('offline'));
  const view = renderHook(
    ({ editable, person }: { editable: boolean; person: string }) =>
      useDraftStores({
        revisionId: 'r',
        person,
        files: [{ fileId: 'f', own: { rowVersion: 0, annotations: [], editable } }],
        ioOf: () => ({ write: call, read: call }),
      }),
    {
      initialProps: { editable: true, person: 'ana:acme' },
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client: queryClient }, children),
    },
  );
  return { view, call, queryClient };
}

afterEach(() => {
  dropPersonalCache(new QueryClient());
  window.sessionStorage.clear();
  vi.useRealTimers();
});

describe('the drafts of a revision', () => {
  it('keeps the unsent marks of one person under that person', () => {
    const { view } = open();
    act(() => void view.result.current.storeOf('f')?.change([mark]));
    expect(Object.keys(window.sessionStorage)).toEqual(['pm.markup:ana:acme:r:f']);
    view.rerender({ editable: true, person: 'ben:acme' });
    expect(view.result.current.storeOf('f')?.getSnapshot().annotations).toEqual([]);
  });

  it('closes a store with unsent marks when the step is answered', () => {
    const { view } = open();
    act(() => void view.result.current.storeOf('f')?.change([mark]));
    view.rerender({ editable: false, person: 'ana:acme' });
    expect(view.result.current.storeOf('f')?.getSnapshot()).toMatchObject({
      state: 'closed',
      annotations: [mark],
    });
  });

  it('lets a store with nothing unsent go when the step is answered', () => {
    const { view } = open();
    view.rerender({ editable: false, person: 'ana:acme' });
    expect(view.result.current.storeOf('f')).toBeUndefined();
  });

  it('keeps no copy of a layer the server no longer holds', () => {
    const { view } = open();
    act(() => void view.result.current.storeOf('f')?.change([mark]));
    act(() => {
      view.result.current.drop('f');
    });
    expect(window.sessionStorage).toHaveLength(0);
    expect(view.result.current.storeOf('f')?.getSnapshot().annotations).toEqual([]);
  });

  it('sends nothing more once the data of the person is dropped', async () => {
    vi.useFakeTimers();
    const { view, call, queryClient } = open();
    act(() => void view.result.current.storeOf('f')?.change([mark]));
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    const sent = call.mock.calls.length;
    expect(sent).toBeGreaterThan(0);
    act(() => {
      dropPersonalCache(queryClient);
    });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(call).toHaveBeenCalledTimes(sent);
  });
});
