import {
  organisationWidgetSchema,
  type DashboardWidget,
  type OrganisationWidget,
} from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { WidgetFrame } from '../../components/widgets/widget-frame';
import { BriefFooter, BriefRow, useEitherLanguage } from './brief-row';
import { emptyFrame, unreadFrame, useCardData } from './widget-state';

export interface OrganisationWidgetCardProps {
  readonly widget: DashboardWidget;
  readonly projectId: string;
}

/** The companies on the project and who leads each: names and roles only. */
export function OrganisationWidgetCard({ widget, projectId }: OrganisationWidgetCardProps) {
  const { t } = useTranslation('dashboard');
  const words = useEitherLanguage();
  const card = useCardData<OrganisationWidget>(widget, projectId, organisationWidgetSchema);
  const { data, title } = card;

  if (!data) return <WidgetFrame {...unreadFrame(card, t)} />;
  if (data.companies === 0) {
    return <WidgetFrame {...emptyFrame(card, t('organisationCard.empty'))} />;
  }

  return (
    <WidgetFrame title={title} status="ready" {...card.freshness} onRetry={card.retry}>
      <p className="mb-2 text-sm font-medium text-ink">
        {t('organisationCard.count', { count: data.companies })}
      </p>
      <ul>
        {data.items.map((company) => (
          <BriefRow
            key={company.participantId}
            name={words(company.nameEn, company.nameAr)}
            link={null}
            details={
              company.leadName === null ? (
                t('organisationCard.vacant')
              ) : (
                <>
                  {words(company.leadRoleEn, company.leadRoleAr)}: <bdi>{company.leadName}</bdi>
                </>
              )
            }
            note={
              company.positionsHeld === 0
                ? undefined
                : t('organisationCard.held', { count: company.positionsHeld })
            }
          />
        ))}
      </ul>
      <BriefFooter
        title={title}
        register={data.link}
        shown={data.hasMore ? data.items.length : undefined}
      />
    </WidgetFrame>
  );
}
