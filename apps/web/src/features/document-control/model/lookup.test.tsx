import { act, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { unexpectedAnswer } from '../../../api/answers';
import { TEST_PROJECT } from '../../../test/fake-api';
import { detail, fakeDrawings } from '../../../test/fake-drawings';
import { renderApp } from '../../../test/render-app';

const path = `/projects/${TEST_PROJECT.projectId}/document-control/drawings/${detail().id}`;

describe('asking whether a file is a model', () => {
  it('keeps the sheet when a later look fails, once the answer was that it is none', async () => {
    const drawings = fakeDrawings({ detail: detail() });
    let isDown = false;
    const answer = drawings.client.call.bind(drawings.client);
    drawings.client.call = (route, options) =>
      isDown && route.operationId === 'getDrawingModel'
        ? Promise.reject(unexpectedAnswer('getDrawingModel', 503))
        : answer(route, options);
    const app = await renderApp({
      path,
      apiClient: drawings.client,
      permissions: ['drawing:view'],
    });
    await screen.findByRole('heading', { level: 1 }, { timeout: 5000 });
    await waitFor(() => {
      expect(drawings.call.mock.calls.map(([route]) => route.operationId)).toContain(
        'getDrawingModel',
      );
      expect(app.queryClient.isFetching()).toBe(0);
    });

    isDown = true;
    await app.queryClient.invalidateQueries();
    // The failure must be recorded, and the page told, which takes one more turn of the loop.
    await waitFor(() => {
      const statuses = app.queryClient
        .getQueryCache()
        .findAll()
        .filter(({ queryKey }) => queryKey.includes('model'))
        .map(({ state }) => state.status);
      expect(statuses).toEqual(['error']);
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

    expect(
      screen.queryByText('Whether this file is a 3D model could not be read.'),
    ).not.toBeInTheDocument();
  });

  it('says so, with a retry, when there is no answer at all', async () => {
    const drawings = fakeDrawings({ detail: detail() });
    const answer = drawings.client.call.bind(drawings.client);
    drawings.client.call = (route, options) =>
      route.operationId === 'getDrawingModel'
        ? Promise.reject(new Error('unreachable'))
        : answer(route, options);
    await renderApp({ path, apiClient: drawings.client, permissions: ['drawing:view'] });

    expect(
      await screen.findByText(
        'Whether this file is a 3D model could not be read.',
        {},
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
