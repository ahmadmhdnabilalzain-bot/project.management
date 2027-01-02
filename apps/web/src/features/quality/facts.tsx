import type { InspectionDetail } from '@pm/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSlotTime } from './slot-time';

/** The plan point the request is for, and whether it still holds later work. */
export function PlanPointFact({
  point,
}: {
  readonly point: NonNullable<InspectionDetail['itpPoint']>;
}) {
  const { t } = useTranslation('quality');
  const slotTime = useSlotTime();
  return (
    <Fact label={t('inspection.planPoint')}>
      <bdi>{point.itpRef}</bdi>
      {' · '}
      {t('inspection.step', { step: point.stepNo })}
      {' · '}
      <bdi>{point.title}</bdi>
      <span className="block text-sm text-text-muted">
        {t(`inspection.pointType.${point.pointType}`)}
        {point.pointType === 'hold' &&
          ` · ${
            point.releasedAt === null
              ? t('inspection.notReleased')
              : t('inspection.releasedOn', { time: slotTime(point.releasedAt) })
          }`}
      </span>
    </Fact>
  );
}

export function Fact({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}
