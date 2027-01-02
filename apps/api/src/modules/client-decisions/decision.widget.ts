/**
 * W48, the client decisions card of the dashboard: the figures of the log and the decisions due
 * first. It reads through `ClientDecisions`, so row security and the viewer's role decide what is
 * counted and listed, exactly as on the log.
 */
import { DECISION_WIDGET_LIMIT, type DecisionWidget } from '@pm/contracts';
import type { WidgetProvider } from '../dashboards/widget-provider.js';
import type { ClientDecisions, WaitingDecision } from './decision.reads.js';

const row = (projectId: string, waiting: WaitingDecision): DecisionWidget['items'][number] => ({
  recordId: waiting.decisionId,
  reference: waiting.ref,
  titleEn: waiting.titleEn,
  titleAr: waiting.titleAr,
  category: waiting.category,
  dueDate: waiting.dueOn,
  daysLate: waiting.daysLate,
  declaredSlipDays: waiting.declaredSlipDays,
  criticalToHandover: waiting.criticalToHandover,
  link: `/projects/${projectId}/client-decisions/${waiting.decisionId}`,
});

export function decisionWidget(decisions: Pick<ClientDecisions, 'board'>): WidgetProvider {
  return {
    widgetId: 'W48',
    accepts: [],
    async read({ principal, projectId }): Promise<DecisionWidget> {
      const { summary, rows, hasMore } = await decisions.board(
        principal,
        projectId,
        DECISION_WIDGET_LIMIT,
      );
      return {
        open: summary.open,
        overdue: summary.overdue,
        dueNext7Days: summary.dueNext7Days,
        oldestOverdueDays: summary.oldestOverdueDays,
        maxDeclaredSlipDays: summary.maxDeclaredSlipDays,
        items: rows.map((waiting) => row(projectId, waiting)),
        hasMore,
      };
    },
  };
}
