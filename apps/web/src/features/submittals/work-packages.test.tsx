import { QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { ApiClientProvider } from '../../api/api-client-context';
import { createQueryClient } from '../../api/query-client';
import { OTHER_PROJECT, TEST_PROJECT, testUser } from '../../test/fake-api';
import { fakeSubmittals } from '../../test/fake-submittals';
import { useWorkPackages } from './work-packages';

const only = (nameEn: string) => [{ id: nameEn, code: '1', nameEn, nameAr: null, parents: [] }];

describe('work packages of two projects', () => {
  it('never_answers_one_project_with_the_packages_of_another', async () => {
    const { client } = fakeSubmittals({
      packages: {
        [TEST_PROJECT.projectId]: only('Tower structure'),
        [OTHER_PROJECT.projectId]: only('Quay wall'),
      },
    });
    const queries = createQueryClient();
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <ApiClientProvider client={client}>
        <QueryClientProvider client={queries}>{children}</QueryClientProvider>
      </ApiClientProvider>
    );
    const user = testUser();
    const { result } = renderHook(
      () => [
        useWorkPackages(user, TEST_PROJECT.projectId).data?.map((row) => row.nameEn),
        useWorkPackages(user, OTHER_PROJECT.projectId).data?.map((row) => row.nameEn),
      ],
      { wrapper },
    );
    await waitFor(() => {
      expect(result.current).toEqual([['Tower structure'], ['Quay wall']]);
    });
  });
});
