/** The assistant's read of the inspection requests: the screen's own list, as the asker. */
import { ASSISTANT_LIMITS, INSPECTION_STATUSES } from '@pm/contracts';
import { z } from 'zod';
import { fact, projectRecord } from '../../../platform/assistant-tools/records.js';
import type { AssistantTool } from '../../../platform/assistant-tools/tool.js';
import type { Database } from '../../../platform/database/database.js';
import type { InspectionReads } from './inspection.read.js';

const argsSchema = z.strictObject({ status: z.enum(INSPECTION_STATUSES).optional() });

export function inspectionListTool(
  reads: Pick<InspectionReads, 'list'>,
  database: Pick<Database, 'withScope'>,
): AssistantTool<z.infer<typeof argsSchema>> {
  return {
    name: 'list_inspections',
    description:
      'Inspection requests of this project, newest first, with the confirmed time of each. Can be narrowed to one status.',
    argsSchema,
    requires: ['wir:view'],
    async read({ projectId, principal, scope }, { status }) {
      const page = await database.withScope(scope, (tx) =>
        reads.list(tx, { principal, projectId }, { status }, ASSISTANT_LIMITS.rowsPerToolCall),
      );
      return {
        scope: { en: 'inspection requests', ar: 'طلبات الفحص' },
        more: page.next !== null,
        records: page.items.map((inspection) =>
          projectRecord({
            recordType: 'inspection_request',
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
