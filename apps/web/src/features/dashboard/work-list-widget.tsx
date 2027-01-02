import {
  ballInCourtWidgetSchema,
  workListWidgetSchema,
  type BallInCourtWidget,
  type DashboardWidget,
  type WorkListWidget,
} from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { WidgetFrame } from '../../components/widgets/widget-frame';
import { useNow } from '../../i18n/use-now';
import { useOpensScreen } from '../notifications/opens-screen';
import { CourtRow } from './court-row';
import { groupOf } from './work-groups';
import { unreadFrame, useCardData } from './widget-state';
import { WorkRow } from './work-row';

/** What differs between the lists of work. */
const WORK_LISTS = {
  W01: {
    schema: workListWidgetSchema,
    empty: 'work.emptyTitle',
    waitsForReader: true,
    allAt: '/my-work',
  },
  W02: {
    schema: ballInCourtWidgetSchema,
    empty: 'board.courtEmpty',
    waitsForReader: false,
    allAt: undefined,
  },
  // The approval queue: the reader's own steps, each with how long is left.
  W32: {
    schema: workListWidgetSchema,
    empty: 'board.approvalsEmpty',
    waitsForReader: true,
    allAt: '/my-work',
  },
} as const;

type CourtItem = BallInCourtWidget['items'][number];

const isCourtItem = (item: WorkListWidget['items'][number] | CourtItem): item is CourtItem =>
  'holders' in item;

export type WorkListId = keyof typeof WORK_LISTS;

export const isWorkList = (id: string): id is WorkListId => Object.hasOwn(WORK_LISTS, id);

export interface WorkListWidgetCardProps {
  readonly widget: DashboardWidget & { readonly id: WorkListId };
  readonly projectId: string;
}

/** My Work, who holds each open record, or what waits for an approval. */
export function WorkListWidgetCard({ widget, projectId }: WorkListWidgetCardProps) {
  const { t } = useTranslation('dashboard');
  const now = useNow();
  const opensScreen = useOpensScreen();
  const { schema, empty, waitsForReader, allAt } = WORK_LISTS[widget.id];
  const card = useCardData<WorkListWidget | BallInCourtWidget>(widget, projectId, schema);
  const { data: list, title } = card;

  if (!list) return <WidgetFrame {...unreadFrame(card, t)} />;
  if (list.items.length === 0) {
    return (
      <WidgetFrame
        title={title}
        status="empty"
        emptyTitle={t(empty)}
        onRetry={card.retry}
        {...card.failedRefresh}
      />
    );
  }

  return (
    <WidgetFrame
      title={title}
      status="ready"
      isWaiting={waitsForReader}
      onRetry={card.retry}
      {...card.freshness}
    >
      <div className="@container">
        <ul>
          {list.items.map((item) => {
            const id = `${item.recordId}:${item.kind}`;
            const shown = { group: groupOf(item, now), canOpen: opensScreen(item.link) };
            if (isCourtItem(item)) return <CourtRow key={id} item={item} {...shown} />;
            return (
              <WorkRow
                key={id}
                item={{
                  id,
                  kind: item.kind,
                  dueAt: item.dueAt,
                  record: {
                    title: item.title,
                    typeLabel: item.typeLabel,
                    reference: item.reference,
                    deepLink: item.link,
                  },
                }}
                showsClock={widget.id === 'W32'}
                {...shown}
              />
            );
          })}
        </ul>
      </div>
      {list.hasMore && (
        <p className="mt-3 flex flex-wrap gap-x-3 text-sm text-text-muted">
          <span>{t('board.firstOnly', { count: list.items.length })}</span>
          {allAt && (
            <Link to={allAt} className="text-accent-text underline underline-offset-4">
              {t('board.allMyWork')}
            </Link>
          )}
        </p>
      )}
    </WidgetFrame>
  );
}
