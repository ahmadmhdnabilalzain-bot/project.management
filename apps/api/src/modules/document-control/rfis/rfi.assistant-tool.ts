/** The assistant's read of the requests for information: the register's own list, as the asker. */
import { ASSISTANT_LIMITS } from '@pm/contracts';
import { z } from 'zod';
import { fact, projectRecord } from '../../../platform/assistant-tools/records.js';
import type { AssistantTool } from '../../../platform/assistant-tools/tool.js';
import { rfiAccess } from './rfi.access.js';
import type { RfiService } from './rfi.service.js';

const argsSchema = z.strictObject({
  /** Only those past the day their answer was due. */
  overdue: z.boolean().optional(),
  /** Only those that wait for the asker's company. */
  waitingOnMe: z.boolean().optional(),
});

export function rfiListTool(
  rfis: Pick<RfiService, 'list'>,
): AssistantTool<z.infer<typeof argsSchema>> {
  return {
    name: 'list_rfis',
    description:
      'Requests for information of this project, newest first. Can be narrowed to the overdue ones or those waiting for the asker’s company.',
    argsSchema,
    requires: ['rfi:view'],
    async read({ tenantId, projectId, userId, orgId, principal }, { overdue, waitingOnMe }) {
      const page = await rfis.list(
        { tenantId, userId, orgId },
        projectId,
        rfiAccess(principal, projectId),
        {
          limit: ASSISTANT_LIMITS.rowsPerToolCall,
          ...(overdue ? { 'filter[overdue]': 'true' as const } : {}),
          ...(waitingOnMe ? { 'filter[waitingOn]': 'me' as const } : {}),
        },
      );
      return {
        scope: overdue
          ? { en: 'overdue requests for information', ar: 'طلبات المعلومات المتأخرة' }
          : { en: 'requests for information', ar: 'طلبات المعلومات' },
        more: page.next !== null,
        records: page.items.map((rfi) =>
          projectRecord({
            recordType: 'rfi',
            recordId: rfi.id,
            ref: rfi.ref ?? 'RFI',
            title: rfi.subject,
            status: rfi.state,
            facts: [
              ...fact('Answer due', 'موعد الرد', rfi.dueOn),
              ...fact('Asked of', 'موجه إلى', rfi.addressedOrgName),
              ...fact('Raised by', 'مقدم من', rfi.ownerOrgName),
            ],
            path: `/projects/${projectId}/document-control/rfis/${rfi.id}`,
          }),
        ),
      };
    },
  };
}
