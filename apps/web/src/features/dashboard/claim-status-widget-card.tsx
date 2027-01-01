import {
  claimStatusWidgetSchema,
  type ClaimStatusWidget,
  type DashboardWidget,
} from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui';
import { WidgetFrame } from '../../components/widgets/widget-frame';
import { useFormatters } from '../../i18n/use-formatters';
import { BriefFooter, BriefRow, useEitherLanguage } from './brief-row';
import { unreadFrame, useCardData } from './widget-state';

export interface ClaimStatusWidgetCardProps {
  readonly widget: DashboardWidget;
  readonly projectId: string;
}

/** Where each unpaid claim stands, and who holds it. There is no amount here (L-062). */
export function ClaimStatusWidgetCard({ widget, projectId }: ClaimStatusWidgetCardProps) {
  const { t } = useTranslation('dashboard');
  const format = useFormatters();
  const words = useEitherLanguage();
  const card = useCardData<ClaimStatusWidget>(widget, projectId, claimStatusWidgetSchema);
  const { data, title } = card;

  if (!data) return <WidgetFrame {...unreadFrame(card, t)} />;
  if (data.items.length === 0) {
    return <WidgetFrame title={title} status="empty" emptyTitle={t('claimsCard.empty')} />;
  }

  return (
    <WidgetFrame title={title} status="ready" {...card.freshness} onRetry={card.retry}>
      <ul>
        {data.items.map((claim) => {
          const holder = words(claim.holderName, claim.holderNameAr);
          return (
            <BriefRow
              key={claim.claimId}
              name={t('claimsCard.name', {
                number: format.number(claim.claimNo),
                contract: claim.contractReference,
              })}
              link={claim.link}
              late={claim.daysLate > 0}
              details={
                <>
                  <bdi>{words(claim.contractorName, claim.contractorNameAr)}</bdi>
                  {' · '}
                  {t('claimsCard.periodTo', { date: format.date(new Date(claim.periodTo)) })}
                  <span className="block text-ink">
                    {t(`claimsCard.stage.${claim.stage}`)}
                    {holder !== '' && (
                      <>
                        {' · '}
                        {t('board.with', { names: holder })}
                      </>
                    )}
                  </span>
                </>
              }
              note={
                claim.daysLate > 0 ? (
                  <Badge tone="danger">{t('claimsCard.late', { count: claim.daysLate })}</Badge>
                ) : claim.dueOn === null ? undefined : (
                  t('updates.due', { date: format.date(new Date(claim.dueOn)) })
                )
              }
            />
          );
        })}
      </ul>
      <BriefFooter
        title={title}
        register={`/projects/${projectId}/payment-claims`}
        shown={data.hasMore ? data.items.length : undefined}
      />
    </WidgetFrame>
  );
}
