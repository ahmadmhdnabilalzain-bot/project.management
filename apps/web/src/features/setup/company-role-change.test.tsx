import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { ApiClientProvider } from '../../api/api-client-context';
import { TEST_ORGANISATION_ID } from '../../test/fake-api';
import { fakeSetup, HOST_ADMINISTRATOR, member } from '../../test/fake-setup';
import { useCompanyRoleChange, type RoleChange } from './company-role-queries';

describe('the keys of giving a company role', () => {
  it('are_new_once_the_change_has_gone_through', async () => {
    const server = fakeSetup();
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <QueryClientProvider client={new QueryClient()}>
        <ApiClientProvider client={server.client}>{children}</ApiClientProvider>
      </QueryClientProvider>
    );
    const { result } = renderHook(
      () => useCompanyRoleChange(HOST_ADMINISTRATOR, TEST_ORGANISATION_ID),
      { wrapper },
    );
    const give: RoleChange = { member: member(), give: ['hr_officer'], take: [] };

    await act(() => result.current.mutateAsync(give));
    await act(() => result.current.mutateAsync(give));

    const [first, second] = server.sent('appointCompanyRole').map((sent) => sent.idempotencyKey);
    expect(first).toBeDefined();
    expect(second).not.toBe(first);
  });
});
