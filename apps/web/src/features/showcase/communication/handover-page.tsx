/** How ready the building is to be handed over, what blocks it, and every item of the closeout. */
import { Card } from '../../../components/ui/card';
import { withNamespace } from '../../../i18n/lazy-namespace';
import { COMPLETION } from '../authority/readiness-page';
import { requiredFor } from '../authority/rules';
import { useAuthority } from '../authority/use-authority';
import type { PageProps } from '../define-area';
import { Figures, Register, ShowcaseHeader, StatusPill } from '../ui';
import { useViewer } from '../viewer';
import { useWords } from './common';
import { useHandover, useOwn } from './data';
import { communicationStrings } from './locales';
import { seesCloseout } from './model';

const TONE = {
  draft: 'neutral',
  in_review: 'info',
  returned: 'danger',
  reopened: 'warning',
  accepted: 'success',
  waived: 'neutral',
  not_applicable: 'neutral',
} as const;
const STATUSES = Object.keys(TONE) as (keyof typeof TONE)[];
const TEST_TONE = {
  passed: 'success',
  failed: 'danger',
  in_progress: 'info',
  planned: 'neutral',
} as const;

function Page(_props: PageProps) {
  const { t, day, company, pick, format } = useWords();
  const viewer = useViewer();
  const handover = useHandover();
  const { provisional_commissioning: commissioning } = useOwn();
  // What the completion certificate needs is the authority register's list, counted here as there.
  const { approvals, title } = useAuthority();
  const needed = [
    ...requiredFor(COMPLETION, approvals),
    ...approvals.filter((each) => each.id === COMPLETION),
  ];
  const missing = needed.filter((each) => each.status !== 'obtained');
  const meter = handover.expected_meter;
  const { quality } = handover.meter_inputs;
  const items = viewer ? handover.items.filter((i) => seesCloseout(viewer, i)) : [];
  const categories = [...new Set(items.map((i) => i.category))];
  const ofTotal = (met: number, total: number) =>
    t('ofTotal', { met: format.number(met), total: format.number(total) });
  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader title={t('handover')} description={t('handoverHint')} />
      <Figures
        tiles={[
          {
            label: t('readiness'),
            value: format.number(meter.readiness_bp / 10_000, {
              style: 'percent',
              maximumFractionDigits: 1,
            }),
          },
          { label: t('blocking'), value: format.number(meter.blocking_count) },
          { label: t('daysLeft'), value: format.number(meter.days_to_handover) },
          {
            label: t('accepted'),
            value: ofTotal(
              handover.items.filter((i) => i.status === 'accepted').length,
              handover.items.length,
            ),
          },
        ]}
      />
      <Card title={t('whatBlocks')}>
        <ul className="list-disc ps-5">
          <li>
            {`${t('authorityItems')}: ${ofTotal(needed.length - missing.length, needed.length)}. ${t('stillMissing')}:`}
            <ul className="list-[circle] ps-5">
              {missing.map((m) => (
                <li key={m.id}>{title(m)}</li>
              ))}
            </ul>
          </li>
          <li>{`${t('holdPoints')}: ${ofTotal(quality.hold_points_released, quality.hold_points_total)}`}</li>
          <li>{`${t('snags')}: ${ofTotal(quality.critical_snags_accepted, quality.critical_snags_total)}`}</li>
          <li>
            {`${t('returnedItems')}: ${format.number(
              handover.items.filter((i) => i.status === 'returned' || i.status === 'reopened')
                .length,
            )}`}
          </li>
        </ul>
      </Card>
      <Card title={t('commissioning')}>
        <ul className="grid gap-4 lg:grid-cols-2">
          {commissioning.map((system) => (
            <li key={system.id}>
              <h3 className="font-medium">{pick(system.name, system.name_ar)}</h3>
              <p className="text-sm text-text-muted">{company(system.company)}</p>
              <ul className="mt-1 flex flex-col gap-1">
                {system.tests.map((test) => (
                  <li key={test.name} className="flex flex-wrap justify-between gap-2 text-sm">
                    <span>{`${pick(test.name, test.name_ar)} · ${day(test.day)}`}</span>
                    <StatusPill tone={TEST_TONE[test.status]}>
                      {t(`test.${test.status}`)}
                    </StatusPill>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </Card>
      <h2 className="text-lg font-medium">{t('closeoutItems')}</h2>
      <Register
        caption={t('closeoutItems')}
        rows={items}
        getRowId={(i) => i.id}
        searchText={(i) => `${i.ref} ${i.title} ${i.title_ar ?? ''}`}
        filters={[
          {
            key: 'category',
            label: t('kind'),
            options: categories.map((c) => ({ value: c, label: t(`closeout.${c}`) })),
            valueOf: (i) => i.category,
          },
          {
            key: 'status',
            label: t('status'),
            options: STATUSES.map((s) => ({ value: s, label: t(`item.${s}`) })),
            valueOf: (i) => i.status,
          },
        ]}
        columns={[
          { key: 'ref', header: t('number'), cell: (i) => i.ref, sortBy: (i) => i.ref },
          {
            key: 'title',
            header: t('subject'),
            cell: (i) => (
              <span className="flex flex-col">
                <span>{pick(i.title, i.title_ar)}</span>
                {i.note && <span className="text-sm text-text-muted">{i.note}</span>}
              </span>
            ),
          },
          { key: 'provider', header: t('provider'), cell: (i) => company(i.provider_company) },
          { key: 'due', header: t('due'), cell: (i) => day(i.due_day), sortBy: (i) => i.due_day },
          {
            key: 'status',
            header: t('status'),
            cell: (i) => <StatusPill tone={TONE[i.status]}>{t(`item.${i.status}`)}</StatusPill>,
          },
        ]}
      />
    </div>
  );
}

export const HandoverPage = withNamespace('showcase-communication', communicationStrings, Page);
