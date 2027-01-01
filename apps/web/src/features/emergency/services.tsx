import type { EmergencyPlanView } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, Heading } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import type { Asked } from './asked';
import { written } from './words';

/** The outside services the lists call, with where each number was read. */
export function Services({
  view,
  isArabic,
  onAsk,
}: {
  readonly view: EmergencyPlanView;
  readonly isArabic: boolean;
  readonly onAsk: (asked: Asked) => void;
}) {
  const { t } = useTranslation('emergency');
  const format = useFormatters();
  return (
    <Card className="flex flex-col gap-3">
      <Heading level={2} id="emergency-services">
        {t('services')}
      </Heading>
      <ul aria-labelledby="emergency-services" className="flex flex-col divide-y divide-divider">
        {view.externals.map((service) => {
          const label = written(isArabic, service.labelEn, service.labelAr);
          const address = written(isArabic, service.addressEn, service.addressAr);
          return (
            <li key={service.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
              <p className="font-medium">
                <bdi lang={label.lang}>{label.text}</bdi>
              </p>
              <a
                className="inline-flex min-h-11 items-center self-start text-lg tabular-nums underline"
                dir="ltr"
                href={`tel:${service.phone}`}
              >
                {service.phone}
              </a>
              {address.text && (
                <p className="text-sm">
                  <bdi lang={address.lang}>{address.text}</bdi>
                </p>
              )}
              <p className="flex flex-wrap items-center gap-x-3 text-sm">
                {service.verification === 'unverified' && (
                  <Badge tone="warning">{t('flag.unverified')}</Badge>
                )}
                {service.recheck && <Badge tone="warning">{t('flag.recheck')}</Badge>}
                {service.sourceUrl && service.sourceCheckedOn && (
                  <a
                    className="underline"
                    href={service.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t('sourceRead', {
                      date: format.date(new Date(`${service.sourceCheckedOn}T12:00:00+04:00`)),
                    })}
                  </a>
                )}
              </p>
              {view.mayEdit && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      onAsk({ kind: 'service', service });
                    }}
                  >
                    {t('edit')}
                    <span className="sr-only"> · {label.text}</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      onAsk({ kind: 'retireService', contactId: service.id });
                    }}
                  >
                    {t('remove')}
                    <span className="sr-only"> · {label.text}</span>
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {view.mayEdit && (
        <Button
          variant="secondary"
          className="self-start"
          onClick={() => {
            onAsk({ kind: 'service' });
          }}
        >
          {t('addService')}
        </Button>
      )}
    </Card>
  );
}
