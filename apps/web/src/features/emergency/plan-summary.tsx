import type { EmergencyPlanView } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { written } from './words';

/** Whether the tree can be trusted today, and where the site is. */
export function PlanSummary({
  plan,
  mayEdit,
  isArabic,
  isSaving,
  onConfirm,
  onEditSite,
}: {
  readonly plan: NonNullable<EmergencyPlanView['plan']>;
  readonly mayEdit: boolean;
  readonly isArabic: boolean;
  readonly isSaving: boolean;
  readonly onConfirm: () => void;
  readonly onEditSite: () => void;
}) {
  const { t } = useTranslation('emergency');
  const format = useFormatters();
  const address = written(isArabic, plan.siteAddressEn, plan.siteAddressAr);
  const isCurrent = plan.status === 'confirmed' && !plan.overdue && !plan.changedSinceConfirmation;
  return (
    <Card className="mb-4 flex flex-col gap-3">
      <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {plan.status === 'draft' && <Badge tone="warning">{t('state.draft')}</Badge>}
        {plan.changedSinceConfirmation && <Badge tone="warning">{t('state.changed')}</Badge>}
        {plan.overdue && <Badge tone="danger">{t('state.overdue')}</Badge>}
        {isCurrent && <Badge tone="success">{t('state.confirmed')}</Badge>}
        {plan.nextReviewOn && (
          <span className="text-sm text-text-muted">
            {t('nextReview', {
              date: format.date(new Date(`${plan.nextReviewOn}T12:00:00+04:00`)),
            })}
          </span>
        )}
      </div>
      <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
        <dt className="text-text-muted">{t('siteAddress')}</dt>
        <dd>{address.text ? <bdi lang={address.lang}>{address.text}</bdi> : t('notWritten')}</dd>
        <dt className="text-text-muted">{t('gateNote')}</dt>
        <dd>{plan.siteGateNote ? <bdi>{plan.siteGateNote}</bdi> : t('notWritten')}</dd>
      </dl>
      {mayEdit && (
        <div className="flex flex-wrap gap-2">
          <Button disabled={isSaving || isCurrent} onClick={onConfirm}>
            {t('confirm')}
          </Button>
          <Button variant="secondary" onClick={onEditSite}>
            {t('editSite')}
          </Button>
        </div>
      )}
    </Card>
  );
}
