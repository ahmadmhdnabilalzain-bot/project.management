import { type DashboardWidget, labourWidgetSchema, type LabourWidget } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { WidgetFrame } from '../../components/widgets/widget-frame';
import { useFormatters } from '../../i18n/use-formatters';
import { useEitherLanguage } from './brief-row';
import { unreadFrame, useCardData } from './widget-state';

export interface LabourWidgetCardProps {
  readonly widget: DashboardWidget;
  readonly projectId: string;
}

type Counts = LabourWidget['total'];

/** The three numbers of one line. A number that may not be shown is said to be so, never zero. */
function Figures({ counts }: { readonly counts: Counts }) {
  const { t } = useTranslation('dashboard');
  const format = useFormatters();
  const figures = [
    [t('labourCard.onSiteNow'), counts.onSiteNow],
    [t('labourCard.presentToday'), counts.presentToday],
    [t('labourCard.deployed'), counts.deployed],
  ] as const;
  return (
    <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
      {figures.map(([label, value]) => (
        <div key={label} className="flex items-baseline gap-1.5">
          <dt className="text-text-muted">{label}</dt>
          <dd className="font-medium text-ink tabular-nums">
            {value === null ? t('labourCard.notShown') : format.number(value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Labour by company and trade. Counts only: no person is on this card (L-061). */
export function LabourWidgetCard({ widget, projectId }: LabourWidgetCardProps) {
  const { t } = useTranslation('dashboard');
  const format = useFormatters();
  const words = useEitherLanguage();
  const card = useCardData<LabourWidget>(widget, projectId, labourWidgetSchema);
  const { data, title } = card;

  if (!data) return <WidgetFrame {...unreadFrame(card, t)} />;
  if (data.total.deployed === 0 && !data.incomplete) {
    return <WidgetFrame title={title} status="empty" emptyTitle={t('labourCard.empty')} />;
  }

  const trades = (company: LabourWidget['companies'][number]): string =>
    company.trades
      .map(({ nameEn, nameAr, deployed }) => {
        const name = words(nameEn, nameAr) || t('labourCard.otherTrades');
        return `${name} ${format.number(deployed)}`;
      })
      .join(' · ');
  const isHeldBack = data.incomplete || data.presenceIncomplete;

  return (
    <WidgetFrame title={title} status="ready" {...card.freshness} onRetry={card.retry}>
      {data.total.deployed > 0 && <Figures counts={data.total} />}
      <ul className="mt-3">
        {data.companies.map((company) => (
          <li key={company.organisationId} className="border-t border-divider py-2">
            <p className="font-medium text-ink">
              <bdi>{words(company.nameEn, company.nameAr)}</bdi>
            </p>
            <Figures counts={company} />
            <p className="mt-1 text-sm text-text-muted">{trades(company)}</p>
          </li>
        ))}
        {data.others !== null && (
          <li className="border-t border-divider py-2">
            <p className="font-medium text-ink">{t('labourCard.others')}</p>
            <Figures counts={data.others} />
          </li>
        )}
      </ul>
      {data.hasMore && (
        <p className="text-sm text-text-muted">
          {t('board.firstOnly', { count: data.companies.length })}
        </p>
      )}
      {isHeldBack && <p className="mt-2 text-sm text-text-muted">{t('labourCard.smallHidden')}</p>}
      <p className="mt-1 text-sm text-text-muted">
        {t('labourCard.asOf', { at: format.dateTime(new Date(data.asOf)) })}
      </p>
    </WidgetFrame>
  );
}
