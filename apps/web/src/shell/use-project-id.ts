import { useParams } from '@tanstack/react-router';

/** The project the address names, if any. Read in one place, so its shape is stated once. */
export function useProjectId(): string | undefined {
  // Feature routes are attached at run time, so the router cannot type their parameters.
  const params: Readonly<Record<string, unknown>> = useParams({ strict: false });
  const projectId = params['projectId'];
  return typeof projectId === 'string' ? projectId : undefined;
}
