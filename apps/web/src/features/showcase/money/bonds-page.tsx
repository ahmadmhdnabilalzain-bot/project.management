import { useTranslation } from 'react-i18next';
import { Register, ShowcaseHeader, StatusPill, type BadgeTone } from '../ui';
import { useViewer } from '../viewer';
import { seesSecurity } from './access';
import { companyName, useMoney, type Security } from './data';
import { moneyPage, useMoneyFormat } from './strings';

type Expiry = 'expired' | 'soon' | 'valid';
/** An end is flagged at least 60 days ahead (spec 05). */
const expiryOf = (security: Security): Expiry =>
  security.expiry_day < 0 ? 'expired' : security.expiry_day <= 60 ? 'soon' : 'valid';
const tones: Record<Expiry, BadgeTone> = { expired: 'danger', soon: 'warning', valid: 'success' };

function Bonds() {
  const { t } = useTranslation('showcase-money');
  const format = useMoneyFormat();
  const data = useMoney();
  const viewer = useViewer();
  if (!viewer) return null;
  const rows = data.securities.filter((security) => seesSecurity(viewer, security));
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('bonds')} description={`${t('bondsHint')} ${t('amounts')}`} />
      <Register
        caption={t('bonds')}
        rows={rows}
        getRowId={(s) => s.id}
        searchText={(s) => `${s.number} ${s.provider} ${companyName(s.contractor)}`}
        filters={[
          {
            key: 'expiry',
            label: t('status'),
            options: (['expired', 'soon', 'valid'] as const).map((value) => ({
              value,
              label: t(`expiry.${value}`),
            })),
            valueOf: expiryOf,
          },
        ]}
        columns={[
          { key: 'number', header: t('number'), cell: (s) => s.number, sortBy: (s) => s.number },
          { key: 'kind', header: t('kind'), cell: (s) => t(`kinds.${s.kind}`) },
          { key: 'contractor', header: t('contractor'), cell: (s) => companyName(s.contractor) },
          { key: 'held', header: t('heldFor'), cell: (s) => t(`heldForValues.${s.held_for}`) },
          { key: 'provider', header: t('provider'), cell: (s) => s.provider },
          {
            key: 'amount',
            header: t('amount'),
            align: 'end',
            cell: (s) => format.number(s.amount_aed),
            sortBy: (s) => s.amount_aed,
          },
          {
            key: 'expires',
            header: t('expires'),
            cell: (s) => format.date(s.expiry_date),
            sortBy: (s) => s.expiry_date,
          },
          {
            key: 'state',
            header: t('status'),
            cell: (s) => (
              <StatusPill tone={tones[expiryOf(s)]}>{t(`expiry.${expiryOf(s)}`)}</StatusPill>
            ),
          },
        ]}
      />
    </div>
  );
}

export const BondsPage = moneyPage(Bonds);
