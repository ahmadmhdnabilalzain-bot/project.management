/**
 * Where an export is kept. Under `stored/`, which is all the document jobs' storage identity may
 * write to, with a name no upload has, so the orphaned-upload cleanup never deletes it.
 */
export const exportKeyFor = (job: {
  readonly tenantId: string;
  readonly projectId: string;
  readonly id: string;
}): string => `t/${job.tenantId}/${job.projectId}/stored/export-${job.id}`;
