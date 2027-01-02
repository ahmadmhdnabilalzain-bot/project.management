import type { NotificationResponse } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { updateTime } from './update-time';

export interface UpdateRowProps {
  readonly update: NotificationResponse;
  /** Whether this build has a screen for the record. */
  readonly canOpen: boolean;
  readonly now: Date;
  readonly onRead: (id: string) => void;
}

/** One entry: what happened, to which record, and when. Unread is said in words as well. */
export function UpdateRow({ update, canOpen, now, onRead }: UpdateRowProps) {
  const { t } = useTranslation('dashboard');
  const format = useFormatters();
  const detailsId = useId();
  const titleRef = useRef<HTMLSpanElement>(null);
  const { record, readAt } = update;
  const isUnread = readAt === null;
  const open = () => {
    if (isUnread) onRead(update.id);
  };

  return (
    <li
      data-row={update.id}
      tabIndex={-1}
      className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 border-b border-divider py-3 last:border-b-0 @lg:grid-cols-[auto_minmax(0,1fr)_auto]"
    >
      <span
        aria-hidden="true"
        className={`mt-2 size-2 rounded-full ${isUnread ? 'bg-accent' : ''}`}
      />
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className={isUnread ? 'font-medium text-ink' : 'text-text'}>
          {isUnread && <span className="sr-only">{t('updates.unread')}</span>}{' '}
          {canOpen ? (
            <Link
              to={record.deepLink}
              aria-describedby={detailsId}
              onClick={open}
              // Padding taken back by the margin: a full touch target that does not move the text.
              className="text-accent-text underline-offset-4 hover:underline max-md:-my-2.5 max-md:inline-block max-md:py-2.5 max-md:underline"
            >
              {update.title}
            </Link>
          ) : (
            <span ref={titleRef} tabIndex={-1} className="rounded-control">
              {update.title}
            </span>
          )}
        </p>
        <div id={detailsId} className="flex flex-col gap-0.5 text-sm text-text-muted">
          <p className="text-text">
            {record.typeLabel}
            {' · '}
            <bdi>{record.reference}</bdi>
            {record.title !== record.reference && (
              <>
                {' · '}
                <bdi>{record.title}</bdi>
              </>
            )}
          </p>
          {(record.when ?? record.place) !== undefined && (
            <p>
              {record.when !== undefined && <bdi>{record.when}</bdi>}
              {record.when !== undefined && record.place !== undefined && ' · '}
              {record.place !== undefined && <bdi>{record.place}</bdi>}
            </p>
          )}
          {record.note !== undefined && (
            <p>
              <bdi>{record.note}</bdi>
            </p>
          )}
          <p>
            {/* A record of the installation belongs to no project. */}
            {record.projectName !== '' && (
              <>
                <bdi>{record.projectName}</bdi>
                {' · '}
              </>
            )}
            <time dateTime={update.createdAt}>
              {updateTime(new Date(update.createdAt), now, format.locale)}
            </time>
            {record.dueDate !== null && (
              <>
                {' · '}
                {t('updates.due', { date: format.date(new Date(record.dueDate)) })}
              </>
            )}
          </p>
        </div>
      </div>
      {isUnread && (
        <Button
          variant="quiet"
          size="sm"
          className="col-start-2 -ms-3 justify-self-start @lg:col-start-3 @lg:row-start-1 @lg:ms-0 @lg:self-start"
          aria-describedby={detailsId}
          onClick={() => {
            // The button goes with the unread mark, so the focus goes to the row it was on.
            const title = titleRef.current ?? document.getElementById(detailsId)?.previousSibling;
            if (title instanceof HTMLElement) {
              (title.querySelector('a') ?? title).focus();
            }
            onRead(update.id);
          }}
        >
          {t('updates.markRead')}
        </Button>
      )}
    </li>
  );
}
