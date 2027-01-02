import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { ApiClientProvider } from '../../api/api-client-context';
import { fakeSetup, HOST_ADMINISTRATOR, PROJECT_RECORD } from '../../test/fake-setup';
import { useSeatChange, type SeatChange } from './queries';

const give: SeatChange = {
  give: 'seat',
  roles: [{ roleKey: 'site_engineer', abacConditions: {} }],
};

describe('the keys of giving a role', () => {
  it('are_new_once_the_change_has_gone_through', async () => {
    const server = fakeSetup();
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <QueryClientProvider client={new QueryClient()}>
        <ApiClientProvider client={server.client}>{children}</ApiClientProvider>
      </QueryClientProvider>
    );
    const { result } = renderHook(
      () => useSeatChange(HOST_ADMINISTRATOR, PROJECT_RECORD.id, 'participant'),
      { wrapper },
    );

    await act(() => result.current.mutateAsync(give));
    await act(() => result.current.mutateAsync(give));

    const [first, second] = server.sent('assignProjectRole').map((sent) => sent.idempotencyKey);
    expect(first).toBeDefined();
    expect(second).not.toBe(first);
  });
});
