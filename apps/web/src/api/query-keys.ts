/** Keys shared by more than one feature, so that nobody has to guess what to clear. */

export const sessionQueryKey = ['session'] as const;
export const disabledModulesQueryKey = ['disabled-modules'] as const;

/** Whose answer is cached: another person, or another company, never reads it. */
export interface ProjectScope {
  readonly identityId: string;
  readonly organisationId: string | null;
}

export const projectQueryKeys = {
  all: ['projects'] as const,
  list: ({ identityId, organisationId }: ProjectScope) =>
    ['projects', identityId, organisationId] as const,
  detail: ({ identityId, organisationId }: ProjectScope, projectId: string) =>
    ['projects', identityId, organisationId, projectId] as const,
};
