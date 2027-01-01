import type { RouteContract } from '@pm/contracts';
import { useMutation } from '@tanstack/react-query';
import { useApiClient } from '../../api/api-client-context';

/** Saves the file a route answers with, under the given name. */
export function useDownload(projectId: string) {
  const client = useApiClient();
  return useMutation({
    mutationFn: async ({
      route,
      params = {},
      filename,
    }: {
      readonly route: RouteContract;
      readonly params?: Readonly<Record<string, string>>;
      readonly filename: string;
    }) => {
      const { blob } = await client.file(route, { params: { projectId, ...params } });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.click();
      // The browser has taken the file by the next turn of the loop.
      setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 0);
    },
  });
}
