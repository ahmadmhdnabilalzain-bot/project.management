/** The assistant's read of planned and certified progress: the overview screen's own figures. */
import type { ProgressFigures } from '@pm/contracts';
import { decide } from '@pm/policy';
import { z } from 'zod';
import { fact, projectRecord, titleOf } from '../../platform/assistant-tools/records.js';
import type { AssistantTool, ToolRecord } from '../../platform/assistant-tools/tool.js';
import type { ProgressReadService } from './progress-read.service.js';

const percent = (bp: number | null): string | null =>
  bp === null ? null : `${(bp / 100).toFixed(1)}%`;

const figureFacts = (figures: ProgressFigures) => [
  ...fact('Certified', 'المعتمد', percent(figures.certifiedBp)),
  ...fact('Planned', 'المخطط', percent(figures.plannedBp)),
  ...fact('Claimed by the contractor', 'المطالب به من المقاول', percent(figures.claimedBp)),
];

export function progressOverviewTool(
  progress: Pick<ProgressReadService, 'overview'>,
): AssistantTool<Record<string, never>> {
  return {
    name: 'progress_overview',
    description:
      'Planned against certified progress of the whole project and of each main work package, ' +
      'as of today, with which packages are on track, at risk or late. It holds no dates of ' +
      'milestones and no handover date.',
    argsSchema: z.strictObject({}),
    requires: ['progress:view'],
    // A project-wide figure: as on the overview route, a role limited to a trade or an area fails.
    allows: ({ principal, projectId, tenantId }) =>
      decide({ principal, permission: 'progress:view', resource: { tenantId, projectId } })
        .effect === 'allow',
    async read({ projectId, principal }) {
      const overview = await progress.overview(principal, projectId, undefined);
      const record = (
        recordId: string,
        ref: string,
        figures: ProgressFigures,
        title?: string,
      ): ToolRecord[] =>
        figures.certifiedBp === null && figures.plannedBp === null
          ? []
          : [
              projectRecord({
                recordType: 'progress_figure',
                recordId,
                ref,
                title,
                status: figures.band ?? undefined,
                facts: [...fact('As of', 'حتى تاريخ', overview.asOf), ...figureFacts(figures)],
              }),
            ];
      return {
        scope: { en: 'planned and certified progress', ar: 'نسب الإنجاز المخططة والمعتمدة' },
        more: false,
        records: [
          ...record(projectId, 'Whole project · المشروع كامل', overview),
          ...overview.packages.flatMap((one) =>
            record(one.wbsNodeId, one.code, one, titleOf(one.name, one.nameAr)),
          ),
        ],
      };
    },
  };
}
