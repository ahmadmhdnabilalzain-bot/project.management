/** The assistant's read of the submittal register: the register's own list, as the asker. */
import { ASSISTANT_LIMITS, SUBMITTAL_KINDS } from '@pm/contracts';
import { z } from 'zod';
import {
  fact,
  type FilterTexts,
  projectRecord,
  scopeOf,
  titleOf,
} from '../../../platform/assistant-tools/records.js';
import type { AssistantTool, Bilingual } from '../../../platform/assistant-tools/tool.js';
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

type Args = z.infer<typeof argsSchema>;

const KINDS: Readonly<Record<(typeof SUBMITTAL_KINDS)[number], Bilingual>> = {
  mas: { en: 'material approvals only', ar: 'اعتماد المواد فقط' },
  shop_drawing: { en: 'shop drawings only', ar: 'المخططات التنفيذية فقط' },
  method_statement: { en: 'method statements only', ar: 'بيانات طريقة العمل فقط' },
  rams: {
    en: 'risk assessments and method statements only',
    ar: 'تقييمات المخاطر وطرق العمل فقط',
  },
  drawing: { en: 'design drawings only', ar: 'المخططات التصميمية فقط' },
  specification: { en: 'specifications only', ar: 'المواصفات فقط' },
  material_sample: { en: 'material samples only', ar: 'عينات المواد فقط' },
  party_approval: {
    en: 'approvals of subcontractors and suppliers only',
    ar: 'اعتماد مقاولي الباطن والموردين فقط',
  },
};

const FILTERS: FilterTexts<Args> = {
  kind: (kind) => KINDS[kind],
  waitingOnMe: (waiting) =>
    waiting ? { en: 'waiting for your company', ar: 'بانتظار شركتكم' } : undefined,
  reviewLate: (late) =>
    late ? { en: 'late in review only', ar: 'المتأخرة في المراجعة فقط' } : undefined,
  // The words searched for were written by the model, so they are not repeated to the reader.
  search: () => ({
    en: 'found by a search of the reference or title',
    ar: 'حسب بحث في الرقم المرجعي أو العنوان',
  }),
};

export function submittalListTool(
  register: Pick<SubmittalDraftService, 'list'>,
): AssistantTool<Args> {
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
        scope: scopeOf({ en: 'submittals', ar: 'طلبات الاعتماد' }, FILTERS, args),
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
