import {
  ballInCourtWidgetSchema,
  workListWidgetSchema,
  type BallInCourtWidget,
  type DashboardWidget,
  type WorkListWidget,
} from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { WidgetFrame } from '../../components/widgets/widget-frame';
import { useLanguage } from '../../i18n/use-language';
import { useNow } from '../../i18n/use-now';
import { logger } from '../../observability/logger';
import { useSignedInUser } from '../auth/session-context';
import { useOpensScreen } from '../notifications/opens-screen';
import { CourtRow } from './court-row';
import { groupOf } from './work-groups';
import { WorkRow } from './work-row';
import { useWidgetFreshness } from './widget-freshness';
import { useWidgetData } from './widget-queries';

/** What differs between the two lists of work. */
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

/** My Work, or who holds each open record. It loads, fails and is tried again on its own. */
export function WorkListWidgetCard({ widget, projectId }: WorkListWidgetCardProps) {
  const { t } = useTranslation('dashboard');
  const language = useLanguage();
  const now = useNow();
  const opensScreen = useOpensScreen();
  const read = useWidgetData(useSignedInUser(), projectId, widget.id, language);
  const freshness = useWidgetFreshness(read);
  const { schema, empty, waitsForReader, allAt } = WORK_LISTS[widget.id];
  const title = widget.title[language];
  const retry = () => void read.retry();

  // The server held the answer against this schema; the type is all that is taken from it here.
  const parsed = read.data?.status === 'ready' ? schema.safeParse(read.data.data) : undefined;
  const list: WorkListWidget | BallInCourtWidget | undefined = parsed?.data;
  const mismatch = parsed?.success === false;
  useEffect(() => {
    if (mismatch) logger.error('A widget answer does not match its schema.', { widget: widget.id });
  }, [mismatch, widget.id]);

  if (!list) {
    return read.isPending ? (
      <WidgetFrame title={title} status="loading" loadingLabel={t('board.loading', { title })} />
    ) : (
      <WidgetFrame
        title={title}
        status="error"
        errorTitle={t('board.widgetFailed')}
        {...(read.error ? { error: read.error } : {})}
        onRetry={retry}
      />
    );
  }
  if (list.items.length === 0) {
    return (
      <WidgetFrame
        title={title}
        status="empty"
        emptyTitle={t(empty)}
        onRetry={retry}
        {...(read.isError && freshness ? { freshness } : {})}
      />
    );
  }

  return (
    <WidgetFrame
      title={title}
      status="ready"
      isWaiting={waitsForReader}
      onRetry={retry}
      {...(freshness ? { freshness } : {})}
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
