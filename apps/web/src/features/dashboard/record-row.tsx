import { Link } from '@tanstack/react-router';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useNow } from '../../i18n/use-now';
import { useDaysAway } from './days-away';
import type { WorkGroup } from './work-groups';

export interface RecordRowProps {
  readonly id: string;
  readonly group: WorkGroup;
  readonly dueAt: string | null;
  /** What the row is called, and what following it opens. */
  readonly name: ReactNode;
  readonly link: string;
  /** Whether this build has a screen for the record. */
  readonly canOpen: boolean;
  /** Which record, and whatever else the list says of it. */
  readonly details: ReactNode;
  /** Whether the row also counts the days to its date, or past it. */
  readonly showsClock?: boolean;
}

/** The layout every list of records shares: what it is, then which one, then by when. */
export function RecordRow({
  id,
  group,
  dueAt,
  name,
  link,
  canOpen,
  details,
  showsClock,
}: RecordRowProps) {
  const { t } = useTranslation('dashboard');
  const format = useFormatters();
  const detailsId = useId();
  const date = dueAt === null ? '' : format.date(new Date(dueAt));
  const now = useNow();
  const daysAway = useDaysAway();

  return (
    <li
      data-row={id}
      tabIndex={-1}
      className={`flex flex-col gap-2 border-b border-divider border-s-4 p-3 last:border-b-0 @lg:flex-row @lg:items-center @lg:justify-between @lg:gap-4 @lg:px-4 ${
        group === 'overdue' ? 'border-s-critical' : 'border-s-transparent'
      }`}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="font-medium text-ink">
          {canOpen ? (
            <Link
              to={link}
              aria-describedby={detailsId}
              // Padding taken back by the margin: a full touch target that does not move the text.
              className="text-accent-text underline-offset-4 hover:underline max-md:-my-2.5 max-md:inline-block max-md:py-2.5 max-md:underline"
            >
              {name}
            </Link>
          ) : (
            name
          )}
        </p>
        <p id={detailsId} className="text-sm text-text-muted">
          {details}
        </p>
      </div>
      <p className="shrink-0 text-sm">
        {group === 'overdue' && <Badge tone="danger">{t('work.overdue', { date })}</Badge>}
        {group === 'today' && <Badge tone="warning">{t('work.dueToday')}</Badge>}
        {group === 'upcoming' && <span>{t('updates.due', { date })}</span>}
        {group === 'undated' && <span className="text-text-muted">{t('work.noDueDate')}</span>}
        {showsClock && dueAt !== null && group !== 'today' && (
          <span className="ms-2 text-text-muted">{daysAway(new Date(dueAt), now)}</span>
        )}
      </p>
    </li>
  );
}
