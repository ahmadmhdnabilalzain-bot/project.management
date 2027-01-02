import { LOOK_AHEAD_WEEKS, type LookAhead, type Programme } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Dialog, ErrorState, Select, Skeleton } from '../../components/ui';
import { cx } from '../../components/ui/class-names';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { useLookAhead, type Weeks } from './look-ahead-queries';
import { useName } from './names';
import { Paged } from './paged';

type Due = LookAhead['activities'][number];

/** The coming weeks of the programme: what is due and what still holds it. */
export function LookAheadDialog({
  programme,
  onClose,
}: {
  readonly programme: Programme;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('programme');
  const format = useFormatters();
  const user = useSignedInUser();
  const [weeks, setWeeks] = useState<Weeks>('4');
  const lookAhead = useLookAhead(user, programme.projectId, weeks);
  const heading = useId();
  const data = lookAhead.data;
  return (
    // Choosing the weeks takes effect at once, so closing loses nothing.
    <Dialog isOpen appliesAtOnce onClose={onClose} title={t('lookAhead.title')}>
      <div className="grid gap-4">
        <Select
          label={t('lookAhead.weeks')}
          value={weeks}
          onChange={(event) => {
            setWeeks(event.target.value as Weeks);
          }}
          options={LOOK_AHEAD_WEEKS.map((value) => ({
            value,
            label: t('lookAhead.week', { count: Number(value) }),
          }))}
        />
        {lookAhead.error && (
          <ErrorState
            title={t('lookAhead.loadFailed')}
            error={lookAhead.error}
            onRetry={() => void lookAhead.refetch()}
            headingLevel={3}
          />
        )}
        {lookAhead.isPending && <Skeleton />}
        {data !== undefined && (
          <>
            <h3 id={heading} className="font-semibold">
              {t('lookAhead.window', {
                from: format.date(new Date(data.from)),
                to: format.date(new Date(data.to)),
              })}
            </h3>
            {data.activities.length === 0 ? (
              <p className="text-sm">{t('lookAhead.none')}</p>
            ) : (
              <Paged items={data.activities}>
                {(visible) => (
                  <ul aria-labelledby={heading} className="grid gap-4">
                    {visible.map((activity) => (
                      <Activity
                        key={activity.activityId}
                        projectId={programme.projectId}
                        activity={activity}
                      />
                    ))}
                  </ul>
                )}
              </Paged>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}

function Activity({ projectId, activity }: { readonly projectId: string; readonly activity: Due }) {
  const { t } = useTranslation('programme');
  const format = useFormatters();
  const name = useName();
  const day = (date: string) => format.date(new Date(date));
  // U-54: an activity with an open blocker shows red, and says so for who cannot see the colour.
  const isBlocked = activity.blockers.length > 0;
  return (
    <li
      className={cx('grid gap-1 border-s-2 ps-3', isBlocked ? 'border-critical' : 'border-border')}
    >
      <p className="break-words">
        <span className="font-semibold">{activity.code}</span> {name(activity)}
      </p>
      <p className="text-sm text-text-muted">
        {t('lookAhead.dates', { start: day(activity.start), finish: day(activity.finish) })}
      </p>
      {(isBlocked || activity.isCritical || activity.isOverdue || activity.isStarted) && (
        <p className="flex flex-wrap gap-2">
          {isBlocked && <Badge tone="danger">{t('lookAhead.blocked')}</Badge>}
          {activity.isOverdue && <Badge tone="danger">{t('lookAhead.overdue')}</Badge>}
          {activity.isCritical && <Badge tone="warning">{t('lookAhead.critical')}</Badge>}
          {activity.isStarted && <Badge tone="info">{t('lookAhead.started')}</Badge>}
        </p>
      )}
      {activity.waitingOn.map((predecessor) => (
        <p key={`${predecessor.activityId}-${predecessor.type}`} className="text-sm break-words">
          {t(`lookAhead.holds.${predecessor.type}`, {
            activity: `${predecessor.code} ${name(predecessor)}`,
          })}
        </p>
      ))}
      {activity.isHeldByOthers && <p className="text-sm">{t('lookAhead.heldByOthers')}</p>}
      {activity.blockers.map((blocker) => (
        <p key={blocker.id} className="text-sm break-words">
          <Link
            to="/projects/$projectId/blockers/$blockerId"
            params={{ projectId, blockerId: blocker.id }}
            className="font-semibold underline"
          >
            {t('lookAhead.blocker', {
              ref: blocker.ref,
              title: name({
                nameEn: blocker.titleEn ?? blocker.titleAr ?? '',
                nameAr: blocker.titleAr,
              }),
            })}
          </Link>
        </p>
      ))}
    </li>
  );
}
