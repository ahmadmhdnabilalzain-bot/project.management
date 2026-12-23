/** What was sent to whom, with which documents, and who acknowledged it. */
import { Card } from '../../../components/ui/card';
import { withNamespace } from '../../../i18n/lazy-namespace';
import type { PageProps } from '../define-area';
import { Facts, RecordLink, Register, ShowcaseHeader, StatusPill } from '../ui';
import { useViewer } from '../viewer';
import { useWords } from './common';
import { useRecords, useTransmittals } from './data';
import { communicationStrings } from './locales';
import { seesTransmittal } from './model';

type Transmittal = ReturnType<typeof useTransmittals>[number];

const isAcknowledged = (tmt: Transmittal) => tmt.receipts.every((r) => r.received_day !== null);

function useItemName() {
  const { documents, submittals } = useRecords();
  const { pick } = useWords();
  return (ref: string): string => {
    const [collection, id] = ref.split(':');
    const document = collection === 'documents' ? documents.find((d) => d.id === id) : undefined;
    if (document) return `${document.number} · ${document.title}`;
    const submittal = submittals.find((s) => s.id === id);
    return submittal ? `${submittal.number} · ${pick(submittal.title, submittal.title_ar)}` : ref;
  };
}

function Receipt({ tmt }: { readonly tmt: Transmittal }) {
  const { t } = useWords();
  return (
    <StatusPill tone={isAcknowledged(tmt) ? 'success' : 'warning'}>
      {t(isAcknowledged(tmt) ? 'received' : 'awaitingReceipt')}
    </StatusPill>
  );
}

function TransmittalRecord({ tmt }: { readonly tmt: Transmittal }) {
  const { t, day, company, person } = useWords();
  const itemName = useItemName();
  return (
    <div className="flex flex-col gap-5">
      <ShowcaseHeader
        title={tmt.ref}
        subtitle={<Receipt tmt={tmt} />}
        breadcrumbs={[{ label: t('transmittals') }, { label: tmt.ref }]}
      />
      <Facts
        facts={[
          { label: t('from'), value: company(tmt.from_company) },
          { label: t('to'), value: tmt.to_companies.map((c) => company(c)).join(' · ') },
          { label: t('purpose'), value: t(`purposes.${tmt.purpose}`) },
          { label: t('sentOn'), value: day(tmt.issued_day) },
          {
            label: t('sentBy'),
            value: tmt.issued_by ? person(tmt.issued_by) : t('bySystem'),
          },
        ]}
      />
      <Card title={t('documents')}>
        <ul className="flex flex-col gap-1">
          {tmt.items.map((item) => (
            <li
              key={item.record}
            >{`${itemName(item.record)} · ${t('revision')} ${item.revision}`}</li>
          ))}
        </ul>
      </Card>
      <Card title={t('receipts')}>
        <ul className="flex flex-col gap-1">
          {tmt.receipts.map((r) => (
            <li key={r.company}>
              {r.received_day === null
                ? t('notReceived', { company: company(r.company) })
                : t('receivedBy', {
                    company: company(r.company),
                    who: person(r.received_by),
                    day: day(r.received_day),
                  })}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function Page({ recordId }: PageProps) {
  const { t, day, company } = useWords();
  const viewer = useViewer();
  const itemName = useItemName();
  const all = useTransmittals();
  const rows = viewer ? all.filter((x) => seesTransmittal(viewer, x)) : [];
  const record = rows.find((x) => x.id === recordId);
  if (record) return <TransmittalRecord tmt={record} />;
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('transmittals')} />
      <Register
        caption={t('transmittals')}
        rows={[...rows].sort((a, b) => b.ref.localeCompare(a.ref))}
        getRowId={(x) => x.id}
        searchText={(x) => `${x.ref} ${x.items.map((i) => itemName(i.record)).join(' ')}`}
        filters={[
          {
            key: 'receipt',
            label: t('receipts'),
            options: [
              { value: 'received', label: t('received') },
              { value: 'waiting', label: t('awaitingReceipt') },
            ],
            valueOf: (x) => (isAcknowledged(x) ? 'received' : 'waiting'),
          },
        ]}
        columns={[
          {
            key: 'ref',
            header: t('number'),
            cell: (x) => <RecordLink to={`communication/transmittals/${x.id}`}>{x.ref}</RecordLink>,
            sortBy: (x) => x.ref,
          },
          { key: 'items', header: t('documents'), cell: (x) => itemName(x.items[0]?.record ?? '') },
          { key: 'from', header: t('from'), cell: (x) => company(x.from_company) },
          {
            key: 'to',
            header: t('to'),
            cell: (x) => x.to_companies.map((c) => company(c)).join(' · '),
          },
          {
            key: 'day',
            header: t('sentOn'),
            cell: (x) => day(x.issued_day),
            sortBy: (x) => x.issued_day,
          },
          { key: 'receipt', header: t('receipts'), cell: (x) => <Receipt tmt={x} /> },
        ]}
      />
    </div>
  );
}

export const TransmittalsPage = withNamespace('showcase-communication', communicationStrings, Page);
