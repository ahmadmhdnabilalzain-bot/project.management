import { getDrawingRoute, scanDrawingCodeRoute, type RouteContract } from '@pm/contracts';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CallOptions } from '../../api/client';
import { refusal, TEST_PROJECT } from '../../test/fake-api';
import { detail, fakeDrawings, SUPERSEDED } from '../../test/fake-drawings';
import { renderApp } from '../../test/render-app';

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv';

async function open(answer: () => Promise<unknown>, language: 'en' | 'ar' = 'en') {
  const drawings = fakeDrawings({ detail: detail() });
  const scan = vi.fn(answer);
  const call = vi.fn((route: RouteContract, options?: CallOptions) =>
    route.operationId === scanDrawingCodeRoute.operationId
      ? scan()
      : drawings.client.call(route, options),
  );
  const app = await renderApp({
    path: `/q/${TOKEN}`,
    language,
    apiClient: { ...drawings.client, call: call as never },
  });
  return { ...app, call };
}

describe('the address a printed code carries', () => {
  it('opens the drawing on the revision that was printed', async () => {
    const { router, call } = await open(() =>
      Promise.resolve({
        status: 200,
        data: {
          projectId: TEST_PROJECT.projectId,
          drawingId: detail().id,
          revisionId: SUPERSEDED.id,
        },
      }),
    );

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(
        `/projects/${TEST_PROJECT.projectId}/document-control/drawings/${detail().id}`,
      );
    });
    expect(router.state.location.search).toEqual({ rev: SUPERSEDED.id });
    expect(call).toHaveBeenCalledWith(
      scanDrawingCodeRoute,
      expect.objectContaining({ body: { token: TOKEN } }),
    );
    await waitFor(() => {
      expect(call).toHaveBeenCalledWith(getDrawingRoute, expect.anything());
    });
  });

  it.each([
    ['en', 'This code does not open a drawing for you'],
    ['ar', 'هذا الرمز لا يفتح لك أي مخطط'],
  ] as const)('says in %s that the code opens nothing, and no more', async (language, title) => {
    await open(
      () => Promise.reject(refusal(404, 'NOT_FOUND', scanDrawingCodeRoute.operationId)),
      language,
    );

    expect(await screen.findByRole('heading', { name: title })).toBeVisible();
    expect(screen.queryByRole('button', { name: /try again|إعادة المحاولة/i })).toBeNull();
  });

  it('offers to ask again when the answer did not come', async () => {
    await open(() =>
      Promise.reject(refusal(503, 'SERVICE_UNAVAILABLE', scanDrawingCodeRoute.operationId)),
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('The code could not be checked');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
  });
});
