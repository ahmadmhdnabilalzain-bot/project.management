/** One person the viewing company holds: facts, specimen card, documents and attendance. */
import type { ReactNode } from 'react';
import { DataTable } from '../../../components/ui/data-table';
import { Facts, ShowcaseHeader, type Fact } from '../ui';
import { documentState } from './model';
import { AttendanceStrip, Section, StatePill } from './parts';
import { SpecimenCard } from './specimen-card';
import { useDayText } from './use-people';
import { useWords } from './words';

export interface PersonDocumentRow {
  readonly type: string;
  readonly number: string;
  readonly day: number;
}

export function PersonDetail({
  name,
  subtitle,
  list,
  facts,
  nationality,
  documents,
  attendance,
  children,
}: {
  readonly name: string;
  readonly subtitle: string;
  /** The register this person was opened from. */
  readonly list: { readonly to: string; readonly label: string };
  readonly facts: readonly Fact[];
  readonly nationality: string;
  readonly documents: readonly PersonDocumentRow[];
  readonly attendance: string;
  readonly children?: ReactNode;
}) {
  const { t, country } = useWords();
  const day = useDayText();
  const card = documents.find((d) => d.type === 'P-EID') ?? documents[0];
  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader
        title={name}
        subtitle={subtitle}
        breadcrumbs={[{ label: list.label, to: list.to }, { label: name }]}
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <Facts
          facts={[...facts, { label: t('person.nationality'), value: country(nationality) }]}
        />
        {card && (
          <SpecimenCard
            labels={{
              title: t('card.title', { name }),
              specimen: t('card.specimen'),
              name: t('common.name'),
              number: t('common.number'),
              nationality: t('person.nationality'),
              expiry: t('common.validUntil'),
              notADocument: t('card.notADocument'),
            }}
            name={name}
            number={card.number}
            nationality={country(nationality)}
            expiry={day(card.day)}
          />
        )}
      </div>
      <Section title={t('person.documents')}>
        <DataTable
          caption={t('person.documents')}
          isCaptionHidden
          rows={documents}
          getRowId={(row) => row.number}
          columns={[
            {
              key: 'document',
              header: t('common.document'),
              cell: (row) => t(`docType.${row.type}`),
            },
            {
              key: 'number',
              header: t('common.number'),
              cell: (row) => <span dir="ltr">{row.number}</span>,
            },
            { key: 'until', header: t('common.validUntil'), cell: (row) => day(row.day) },
            {
              key: 'state',
              header: t('common.state'),
              cell: (row) => <StatePill state={documentState(row.day)} />,
            },
          ]}
        />
      </Section>
      <AttendanceStrip attendance={attendance} />
      {children}
    </div>
  );
}
