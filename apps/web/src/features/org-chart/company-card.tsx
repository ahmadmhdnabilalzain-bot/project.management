import type { OrgChartCompany, OrgChartSeat } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, Heading } from '../../components/ui';
import type { Asked } from './chart-dialog';
import { companyName, partyLabelKey, seatName } from './names';

interface Props {
  readonly company: OrgChartCompany;
  readonly isArabic: boolean;
  readonly onAsk: (asked: Asked) => void;
}

/** One company: its seats, who holds them, and what is expected and not filled. */
export function CompanyCard({ company, isArabic, onAsk }: Props) {
  const { t } = useTranslation(['org-chart', 'shell']);
  const name = companyName(company, isArabic);
  return (
    <Card className="flex h-full flex-col gap-3 bg-raised">
      <header>
        <Heading level={3}>
          <bdi lang={name.lang}>{name.text}</bdi>
        </Heading>
        <p className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-text-muted">
          {t(partyLabelKey(company.partyType), { ns: 'shell', defaultValue: company.partyType })}
          {company.recordOnly && <Badge tone="neutral">{t('noLogin')}</Badge>}
        </p>
      </header>

      {company.seats.length === 0 ? (
        <p className="text-sm text-text-muted">{t('noSeats')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-divider">
          {company.seats.map((seat) => (
            <SeatRow
              key={seat.id}
              seat={seat}
              company={company}
              isArabic={isArabic}
              onAsk={onAsk}
            />
          ))}
        </ul>
      )}

      {company.gaps.length > 0 && (
        <div className="rounded-control border border-divider bg-surface-2 p-3 text-sm">
          <p className="font-medium">{t('gap.heading')}</p>
          <ul className="mt-1">
            {company.gaps.map((gap) => (
              <li key={gap.roleCode}>
                {isArabic ? gap.roleNameAr : gap.roleNameEn}
                <span className="text-text-muted"> · {t(`gap.${gap.basis}`)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {company.roleIds.length > 0 && (
        <Button
          variant="secondary"
          className="mt-auto self-start"
          onClick={() => {
            onAsk({ kind: 'addSeat', company });
          }}
        >
          {t('addSeat')}
          <span className="sr-only"> · {name.text}</span>
        </Button>
      )}
    </Card>
  );
}

function SeatRow({ seat, company, isArabic, onAsk }: Props & { readonly seat: OrgChartSeat }) {
  const { t } = useTranslation('org-chart');
  const title = seatName(seat, isArabic);
  return (
    <li className="py-2 first:pt-0 last:pb-0">
      <p className="text-sm text-text-muted">
        <bdi>{title}</bdi>
      </p>
      {seat.holders.length === 0 && <p>{t('vacant')}</p>}
      {seat.holders.map((holder) => (
        <div key={holder.id}>
          <p className="font-medium">
            <bdi>{holder.name}</bdi>
          </p>
          {(holder.workPhone ?? holder.workEmail) && (
            <p className="flex flex-wrap gap-x-3 text-sm">
              {holder.workPhone && (
                <a className="underline" dir="ltr" href={`tel:${holder.workPhone}`}>
                  {holder.workPhone}
                </a>
              )}
              {holder.workEmail && (
                <a className="underline break-all" dir="ltr" href={`mailto:${holder.workEmail}`}>
                  {holder.workEmail}
                </a>
              )}
            </p>
          )}
        </div>
      ))}
      {company.mayEdit && (
        <div className="mt-1 flex flex-wrap gap-2">
          {seat.holders.length === 0 ? (
            <>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  onAsk({
                    kind: 'seatPerson',
                    company,
                    positionId: seat.id,
                    contactAllowed: seat.contactAllowed,
                  });
                }}
              >
                {t('seatPerson')}
                <span className="sr-only"> · {title}</span>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  onAsk({ kind: 'removeSeat', positionId: seat.id, rowVersion: seat.rowVersion });
                }}
              >
                {t('removeSeat')}
                <span className="sr-only"> · {title}</span>
              </Button>
            </>
          ) : (
            seat.holders.map((holder) => (
              <Button
                key={holder.id}
                size="sm"
                variant="ghost"
                onClick={() => {
                  onAsk({
                    kind: 'endHolding',
                    positionId: seat.id,
                    holderId: holder.id,
                    rowVersion: holder.rowVersion,
                    name: holder.name,
                  });
                }}
              >
                {t('endHolding')}
                <span className="sr-only"> · {holder.name}</span>
              </Button>
            ))
          )}
        </div>
      )}
    </li>
  );
}
