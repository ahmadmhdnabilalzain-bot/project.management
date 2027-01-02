/**
 * The storage key of one part of a model. It lies with the project's stored files and carries the
 * mark of a grant-protected file, so a sweep that cannot ask about it keeps it; the attachment
 * sweeper asks the database whether a job names it (`pm_grants.attachment_status_of_key`).
 */
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** The last segment of a part's key, as the sweep recognises it. */
export const MODEL_PART_NAME = `protected-model-${UUID}-${UUID}-[0-9]{1,3}`;

export function modelPartKey(
  scope: { readonly tenantId: string; readonly projectId: string; readonly jobId: string },
  attempt: string,
  part: number,
): string {
  const { tenantId, projectId, jobId } = scope;
  return `t/${tenantId}/${projectId}/stored/protected-model-${jobId}-${attempt}-${String(part)}`;
}
