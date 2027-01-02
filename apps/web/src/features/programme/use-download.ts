import { CONSTRAINTS_NOT_KEPT_HEADER, NOT_KEPT_HEADER, type RouteContract } from '@pm/contracts';
import { useMutation } from '@tanstack/react-query';
import { useApiClient } from '../../api/api-client-context';

/** The activity codes of the header: percent-encoded, comma-separated. */
const codesIn = (header: string | null): string[] =>
  header === null ? [] : header.split(',').map(decodeURIComponent);

/** `CODE=count,...` as the screen writes it. */
const countsIn = (header: string | null): string[] =>
  header === null
    ? []
    : header.split(',').map((entry) => {
        const [code, count] = entry.split('=');
        return `${code ?? ''} (${count ?? ''})`;
      });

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
      const { blob, headers } = await client.file(route, { params: { projectId, ...params } });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.click();
      // The browser has taken the file by the next turn of the loop.
      setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 0);
      return {
        notKept: codesIn(headers.get(CONSTRAINTS_NOT_KEPT_HEADER)),
        alsoNotKept: countsIn(headers.get(NOT_KEPT_HEADER)),
      };
    },
  });
}
