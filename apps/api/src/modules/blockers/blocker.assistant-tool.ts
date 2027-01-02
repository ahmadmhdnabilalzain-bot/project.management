/** The assistant's read of the site blockers: the register's own list, as the asker. */
import { ASSISTANT_LIMITS } from '@pm/contracts';
import { z } from 'zod';
import {
  fact,
  type FilterTexts,
  projectRecord,
  scopeOf,
  titleOf,
} from '../../platform/assistant-tools/records.js';
import type { AssistantTool } from '../../platform/assistant-tools/tool.js';
import type { Database } from '../../platform/database/database.js';
import type { BlockerService } from './blocker.service.js';

const argsSchema = z.strictObject({
  /** `blocked`: what holds the asker's company up; `blocking`: what it holds up. */
  role: z.enum(['blocked', 'blocking', 'all']).optional(),
  /** Only those still open after the day they were needed. */
  late: z.boolean().optional(),
});

type Args = z.infer<typeof argsSchema>;

const ROLES = {
  blocked: { en: 'holding your company up', ar: 'التي تعطل شركتكم' },
  blocking: { en: 'that your company holds up', ar: 'التي تعطلها شركتكم' },
  all: undefined,
};

const FILTERS: FilterTexts<Args> = {
  role: (role) => ROLES[role],
  late: (late) => (late ? { en: 'late only', ar: 'المتأخرة فقط' } : undefined),
};

export function blockerListTool(
  blockers: Pick<BlockerService, 'list'>,
  database: Pick<Database, 'withScope'>,
): AssistantTool<Args> {
  return {
    name: 'list_blockers',
    description:
      'Site blockers of this project: what is holding work up, who is blocked and by when it is needed.',
    argsSchema,
    requires: ['blocker:view'],
    async read({ projectId, principal, scope }, args) {
      const { role, late } = args;
      const page = await database.withScope(scope, (tx) =>
        blockers.list(
          tx,
          { principal, projectId },
          { limit: ASSISTANT_LIMITS.rowsPerToolCall, role, late },
        ),
      );
      return {
        scope: scopeOf({ en: 'site blockers', ar: 'معوقات الموقع' }, FILTERS, args),
        more: page.next !== null,
        records: page.items.map((blocker) =>
          projectRecord({
            recordType: 'blocker',
            recordId: blocker.id,
            ref: blocker.ref,
            title: titleOf(blocker.titleEn, blocker.titleAr),
            status: blocker.status,
            facts: [
              ...fact('Needed by', 'مطلوب قبل', blocker.neededBy),
              ...fact('Expected to clear', 'متوقع رفعه', blocker.expectedClearDate),
            ],
            path: `/projects/${projectId}/blockers/${blocker.id}`,
          }),
        ),
      };
    },
  };
}
