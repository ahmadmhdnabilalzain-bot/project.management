import userEvent from '@testing-library/user-event';
import { fakeHandover, type FakeHandover } from './fake-handover';
import { renderApp } from './render-app';

/** A handover page with a person who may act, and what that person's requests sent. */
export async function renderHandover(path: string, server: FakeHandover) {
  const handover = fakeHandover(server);
  await renderApp({
    path,
    permissions: ['closeout:view', 'toc:view', 'toc:create'],
    apiClient: handover.client,
  });
  const sent = (operationId: string) =>
    handover.call.mock.calls
      .filter(([route]) => route.operationId === operationId)
      .map(([, options]) => options);
  return { sent, user: userEvent.setup() };
}
