import type { WorkItemResponse } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import type { WorkGroup } from './work-groups';

/** What the steps this build knows ask for. Another step says only that it is the person's. */
const VERBS = {
  contractorCheck: 'work.verb.contractorCheck',
  consultantReview: 'work.verb.consultantReview',
} as const;

const isKnownStep = (key: string): key is keyof typeof VERBS => Object.hasOwn(VERBS, key);

export interface WorkRowProps {
  readonly item: WorkItemResponse;
  readonly group: WorkGroup;
  /** Whether this build has a screen for the record. */
  readonly canOpen: boolean;
}

/** One thing to do: the verb and what it is about, then which record, then by when. */
export function WorkRow({ item, group, canOpen }: WorkRowProps) {
  const { t } = useTranslation('dashboard');
  const format = useFormatters();
  const detailsId = useId();
  const { record } = item;
  const action = t(isKnownStep(item.stepKey) ? VERBS[item.stepKey] : 'work.verb.other', {
    title: record.title,
  });
  const date = item.dueAt === null ? '' : format.date(new Date(item.dueAt));

  return (
    <li
      className={`flex flex-col gap-2 border-b border-divider border-s-4 p-3 last:border-b-0 @lg:flex-row @lg:items-center @lg:justify-between @lg:gap-4 @lg:px-4 ${
        group === 'overdue' ? 'border-s-critical' : 'border-s-transparent'
      }`}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="font-medium text-ink">
          {canOpen ? (
            <Link
              to={record.deepLink}
              aria-describedby={detailsId}
              // Padding taken back by the margin: a full touch target that does not move the text.
              className="text-accent-text underline-offset-4 hover:underline max-md:-my-2.5 max-md:inline-block max-md:py-2.5 max-md:underline"
            >
              {action}
            </Link>
          ) : (
            action
          )}
        </p>
        <p id={detailsId} className="text-sm text-text-muted">
          {record.typeLabel}
          {' · '}
          <bdi>{record.reference}</bdi>
          {' · '}
          <bdi>{record.projectName}</bdi>
        </p>
      </div>
      <p className="shrink-0 text-sm">
        {group === 'overdue' && <Badge tone="danger">{t('work.overdue', { date })}</Badge>}
        {group === 'today' && <Badge tone="warning">{t('work.dueToday')}</Badge>}
        {group === 'upcoming' && <span>{t('updates.due', { date })}</span>}
        {group === 'undated' && <span className="text-text-muted">{t('work.noDueDate')}</span>}
      </p>
    </li>
  );
}
