/** The assistant's read of the submittal register: the register's own list, as the asker. */
import { ASSISTANT_LIMITS, SUBMITTAL_KINDS } from '@pm/contracts';
import { z } from 'zod';
import { fact, projectRecord, titleOf } from '../../../platform/assistant-tools/records.js';
import type { AssistantTool } from '../../../platform/assistant-tools/tool.js';
import { submittalAccess } from './submittal.access.js';
import type { SubmittalDraftService } from './submittal-draft.service.js';

const argsSchema = z.strictObject({
  kind: z.enum(SUBMITTAL_KINDS).optional(),
  /** Only those that wait for the asker's company. */
  waitingOnMe: z.boolean().optional(),
  /** Only those still in review after the day they were due. */
  reviewLate: z.boolean().optional(),
  /** Part of the reference or of the title. */
  search: z.string().trim().min(2).max(100).optional(),
});

export function submittalListTool(
  register: Pick<SubmittalDraftService, 'list'>,
): AssistantTool<z.infer<typeof argsSchema>> {
  return {
    name: 'list_submittals',
    description:
      'Submittals and drawing approvals of this project, newest first. Can be searched by title or reference and narrowed by kind, late review or what waits for the asker’s company.',
    argsSchema,
    requires: ['submittal:view'],
    async read({ tenantId, projectId, userId, orgId, principal }, args) {
      const page = await register.list(
        { tenantId, userId, orgId },
        projectId,
        submittalAccess(principal, projectId),
        {
          limit: ASSISTANT_LIMITS.rowsPerToolCall,
          ...(args.search === undefined ? {} : { q: args.search }),
          ...(args.kind === undefined ? {} : { 'filter[kind]': [args.kind] }),
          ...(args.waitingOnMe ? { 'filter[waitingOn]': 'me' as const } : {}),
          ...(args.reviewLate ? { 'filter[review]': 'late' as const } : {}),
        },
      );
      return {
        scope: { en: 'submittals', ar: 'طلبات الاعتماد' },
        more: page.next !== null,
        records: page.items.map((submittal) =>
          projectRecord({
            recordType: 'submittal',
            recordId: submittal.id,
            ref: submittal.ref ?? 'Draft',
            title: titleOf(submittal.titleEn, submittal.titleAr),
            status: submittal.state,
            facts: [
              ...fact('Review due', 'موعد المراجعة', submittal.reviewDueOn),
              ...fact('Send again by', 'إعادة التقديم قبل', submittal.resubmissionDueOn),
            ],
            path: `/projects/${projectId}/document-control/submittals/${submittal.id}`,
          }),
        ),
      };
    },
  };
}
