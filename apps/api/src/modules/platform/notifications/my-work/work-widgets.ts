import {
  WORK_LIST_TEXT_LIMITS,
  WORK_LIST_WIDGET_LIMIT,
  type BallInCourtWidget,
  type WidgetId,
  type WorkListWidget,
} from '@pm/contracts';
import type { WidgetProvider, WidgetRequest } from '../../../dashboards/widget-provider.js';
import type { NotificationFeed } from '../feed/notification-feed.js';
import type { NotificationViewer } from '../ports.js';
import { firstVisible } from './first-visible.js';
import type { MyWork, MyWorkItem } from './my-work.service.js';

/** One more than the card lists, to know whether more of what the caller may see waits. */
const WANTED = WORK_LIST_WIDGET_LIMIT + 1;

/** A record's words are as long as its module allows; a long one is shortened, never refused. */
const fit = (text: string, limit: number): string =>
  text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;

const row = ({ kind, dueAt, overdue, record }: MyWorkItem): WorkListWidget['items'][number] => ({
  recordId: record.id,
  recordType: record.type,
  kind,
  typeLabel: fit(record.typeLabel, WORK_LIST_TEXT_LIMITS.typeLabel),
  reference: fit(record.reference, WORK_LIST_TEXT_LIMITS.reference),
  title: fit(record.title, WORK_LIST_TEXT_LIMITS.title),
  status: fit(record.status, WORK_LIST_TEXT_LIMITS.status),
  dueAt,
  overdue,
  link: record.deepLink,
});

/** The card of `found`, which holds at most one item more than a card lists. */
const card = <T extends MyWorkItem, R>(found: readonly T[], item: (one: T) => R) => ({
  items: found.slice(0, WORK_LIST_WIDGET_LIMIT).map(item),
  // Of what the caller may see only, so that it never says a hidden record waits.
  hasMore: found.length > WORK_LIST_WIDGET_LIMIT,
});

/** W01 (what waits for me) and W02 (the ball in court), on one project. */
export function workWidgets(work: MyWork, feed: NotificationFeed): readonly WidgetProvider[] {
  const viewer = async ({ principal, language }: WidgetRequest): Promise<NotificationViewer> => {
    const stored = await feed.viewerFor(principal);
    return language === undefined ? stored : { ...stored, locale: language };
  };
  const source = (
    widgetId: WidgetId,
    read: (who: NotificationViewer, projectId: string) => Promise<WorkListWidget>,
  ): WidgetProvider => ({
    widgetId,
    accepts: [],
    read: async (request) => read(await viewer(request), request.projectId),
  });
  return [
    source('W01', async (who, project) => {
      const mine = await firstVisible(
        WANTED,
        (after, limit) => work.list(who, { project }, { limit, after }),
        (item) => item.id,
      );
      return card(mine, row);
    }),
    source('W02', async (who, project): Promise<BallInCourtWidget> => {
      const court = await work.ballInCourt(who, project, WANTED);
      return card(court, (item) => ({
        ...row(item),
        holders: item.holders.map((name) => fit(name, WORK_LIST_TEXT_LIMITS.holder)),
        since: item.since.toISOString(),
      }));
    }),
  ];
}
