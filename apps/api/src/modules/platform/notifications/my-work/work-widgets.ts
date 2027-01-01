import { WORK_LIST_WIDGET_LIMIT, type WidgetId, type WorkListWidget } from '@pm/contracts';
import type { WidgetProvider, WidgetRequest } from '../../../dashboards/widget-provider.js';
import type { NotificationFeed } from '../feed/notification-feed.js';
import type { NotificationViewer } from '../ports.js';
import type { MyWork, MyWorkItem } from './my-work.service.js';

/** What a card reads: the most one description call takes, and far more than it lists. */
const SCAN_LIMIT = 100;

const card = (items: readonly MyWorkItem[]): WorkListWidget => ({
  items: items.slice(0, WORK_LIST_WIDGET_LIMIT).map(({ kind, dueAt, overdue, record }) => ({
    recordId: record.id,
    recordType: record.type,
    kind,
    typeLabel: record.typeLabel,
    reference: record.reference,
    title: record.title,
    status: record.status,
    dueAt,
    overdue,
    link: record.deepLink,
  })),
  // Of what the caller may see only, so that it never says a hidden record waits.
  hasMore: items.length > WORK_LIST_WIDGET_LIMIT,
});

/** W01 (what waits for me) and W02 (what waits for my company), on one project. */
export function workWidgets(work: MyWork, feed: NotificationFeed): readonly WidgetProvider[] {
  const viewer = async ({ principal, language }: WidgetRequest): Promise<NotificationViewer> => {
    const stored = await feed.viewerFor(principal);
    return language === undefined ? stored : { ...stored, locale: language };
  };
  const source = (
    widgetId: WidgetId,
    read: (who: NotificationViewer, projectId: string) => Promise<readonly MyWorkItem[]>,
  ): WidgetProvider => ({
    widgetId,
    accepts: [],
    read: async (request) => card(await read(await viewer(request), request.projectId)),
  });
  return [
    source('W01', async (who, project) => {
      const { items } = await work.list(who, { project }, { limit: SCAN_LIMIT });
      return items;
    }),
    source('W02', (who, project) => work.companyCourt(who, project, SCAN_LIMIT)),
  ];
}
