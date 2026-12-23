/** Will the handover date hold? What is late, what float takes up, and the recovery action. */
import { RecordLink } from '../ui';
import { useViewer } from '../viewer';
import { useOperations, useOwn } from '../communication/data';
import { allActions } from '../communication/model';
import { contractViews } from '../money/access';
import { useMoney } from '../money/data';
import { outlookOf } from './model/outlook';
import type { Site } from './page';

/** The action of the meetings that carries the recovery plan of the enclosure. */
const RECOVERY_ACTION = 'ACT-LH-107';

export function DateOutlook({ site }: { readonly site: Site }) {
  const { t, data, date, planDate, format, nameOf, nameIn, today, language } = site;
  const viewer = useViewer();
  const money = useMoney(viewer);
  const operations = useOperations();
  const own = useOwn();
  const outlook = outlookOf(data.programme.activities, data.project);
  const action = allActions(
    operations.meetings,
    own.provisional_action_follow_up,
    operations.actions,
    today,
  ).find((each) => each.code === RECOVERY_ACTION);
  const extended =
    viewer && money
      ? contractViews(viewer, money).filter((c) => c.kind === 'main_contract' && c.daysAsked > 0)
      : [];
  const days = (value: number) => format.number(value);
  return (
    <section className="flex flex-col gap-2" aria-labelledby="date-outlook">
      <h2 id="date-outlook" className="text-lg font-medium">
        {t('outlook.title')}
      </h2>
      <p className="font-medium">
        {t(outlook.slip > 0 ? 'outlook.slips' : 'outlook.holds', {
          date: planDate(outlook.forecast),
          baseline: planDate(outlook.baseline),
          days: days(outlook.slip),
        })}
      </p>
      {outlook.noFloat.length > 0 && (
        <p>{t('outlook.noFloat', { names: outlook.noFloat.map(nameIn).join(t('outlook.and')) })}</p>
      )}
      {outlook.lateMilestone && (
        <p>
          {t('outlook.milestone', {
            days: days(outlook.lateMilestone.days),
            date: planDate(outlook.lateMilestone.forecast),
          })}{' '}
          {t('outlook.absorbed', { days: days(outlook.floatOfLate) })}
        </p>
      )}
      {action && (
        <p>
          {t('outlook.recovery', {
            code: action.code,
            title: language === 'ar' ? action.titleAr : action.title,
            owner: nameOf(action.owner),
            due: date(action.dueDay),
          })}{' '}
          {t('outlook.daysWon')}{' '}
          <RecordLink to="communication/actions">{t('outlook.open')}</RecordLink>
        </p>
      )}
      {extended.map((c) => (
        <p key={c.id}>
          {t('outlook.extension', {
            company: nameOf(c.company),
            days: days(c.daysAsked),
            date: format.date(new Date(`${c.end}T12:00:00+04:00`)),
          })}
        </p>
      ))}
      {extended.length > 0 && (
        <RecordLink to="money/variations">{t('outlook.variations')}</RecordLink>
      )}
    </section>
  );
}
