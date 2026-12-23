import type { SiteCompanyListResponse, SiteSettingsResponse } from '@pm/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '../../components/ui';
import { useCompanyName } from './company-name';
import { RECORD_NUMBERS, REPORT_NUMBERS, TIME_FIELDS, type NumberField } from './settings-model';

type Companies = SiteCompanyListResponse['items'] | undefined;

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs text-text-faint">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const GRID = 'grid grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-3';

export function SettingsRead({
  settings,
  companies,
}: {
  readonly settings: SiteSettingsResponse;
  readonly companies: Companies;
}) {
  const { t } = useTranslation('site');
  const company = useCompanyName(companies);
  const number = (field: NumberField) => (
    <Fact key={field} label={t(`settings.${field}`)}>
      {settings[field]}
    </Fact>
  );
  return (
    <div className="flex max-w-4xl flex-col gap-5">
      <Card title={t('settings.reporting')}>
        <dl className={GRID}>
          {TIME_FIELDS.map((field) => (
            <Fact key={field} label={t(`settings.${field}`)}>
              <bdi dir="ltr">{settings[field]}</bdi>
            </Fact>
          ))}
          {(Object.keys(REPORT_NUMBERS) as NumberField[]).map(number)}
          <Fact label={t('settings.dsrGranularity')}>
            {t(`settings.${settings.dsrGranularity}`)}
          </Fact>
          <Fact label={t('settings.reporters')}>
            <bdi>
              {settings.requiredReporterOrgIds.length === 0
                ? t('settings.mainContractor')
                : settings.requiredReporterOrgIds.map(company).join('، ')}
            </bdi>
          </Fact>
        </dl>
      </Card>
      <Card title={t('settings.records')}>
        <dl className={GRID}>
          {(Object.keys(RECORD_NUMBERS) as NumberField[]).map(number)}
          <Fact label={t('settings.weatherStationId')}>
            {settings.weatherStationId ?? t('settings.noStation')}
          </Fact>
        </dl>
      </Card>
    </div>
  );
}
