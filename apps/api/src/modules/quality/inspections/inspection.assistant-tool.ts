/** The assistant's read of the inspection requests: the screen's own list, as the asker. */
import { ASSISTANT_LIMITS, INSPECTION_STATUSES } from '@pm/contracts';
import { z } from 'zod';
import {
  fact,
  type FilterTexts,
  projectRecord,
  scopeOf,
} from '../../../platform/assistant-tools/records.js';
import type { AssistantTool, Bilingual } from '../../../platform/assistant-tools/tool.js';
import type { Database } from '../../../platform/database/database.js';
import type { InspectionReads } from './inspection.read.js';

const argsSchema = z.strictObject({ status: z.enum(INSPECTION_STATUSES).optional() });

type Args = z.infer<typeof argsSchema>;

const STATUSES: Readonly<Record<(typeof INSPECTION_STATUSES)[number], Bilingual>> = {
  draft: { en: 'drafts only', ar: 'المسودات فقط' },
  submitted: { en: 'submitted only', ar: 'المقدمة فقط' },
  scheduled: { en: 'scheduled only', ar: 'المجدولة فقط' },
  returned: { en: 'returned only', ar: 'المعادة فقط' },
  approved: { en: 'approved only', ar: 'المعتمدة فقط' },
  approved_with_comments: { en: 'approved with comments only', ar: 'المعتمدة بملاحظات فقط' },
  rejected: { en: 'rejected only', ar: 'المرفوضة فقط' },
  cancelled: { en: 'cancelled only', ar: 'الملغاة فقط' },
};

const FILTERS: FilterTexts<Args> = { status: (status) => STATUSES[status] };

export function inspectionListTool(
  reads: Pick<InspectionReads, 'list'>,
  database: Pick<Database, 'withScope'>,
): AssistantTool<Args> {
  return {
    name: 'list_inspections',
    description:
      'Inspection requests of this project, newest first, with the confirmed time of each. Can be narrowed to one status.',
    argsSchema,
    requires: ['wir:view'],
    async read({ projectId, principal, scope }, args) {
      const { status } = args;
      const page = await database.withScope(scope, (tx) =>
        reads.list(tx, { principal, projectId }, { status }, ASSISTANT_LIMITS.rowsPerToolCall),
      );
      return {
        scope: scopeOf({ en: 'inspection requests', ar: 'طلبات الفحص' }, FILTERS, args),
        more: page.next !== null,
        records: page.items.map((inspection) =>
          projectRecord({
            recordType: 'wir',
            recordId: inspection.id,
            ref: inspection.ref,
            status: inspection.status,
            facts: fact('Confirmed for', 'مؤكد في', inspection.scheduledFor),
          }),
        ),
      };
    },
  };
}
