/** Keys shared by more than one feature, so that nobody has to guess what to clear. */
export const projectQueryKeys = {
  all: ['projects'] as const,
  list: (organisationId: string | null) => ['projects', organisationId] as const,
  detail: (organisationId: string | null, projectId: string) =>
    ['projects', organisationId, projectId] as const,
};
