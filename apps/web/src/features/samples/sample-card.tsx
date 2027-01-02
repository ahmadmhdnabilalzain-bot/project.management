import type { MaterialSample, SubmittalDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, ErrorState, Heading, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useSignedInUser } from '../auth/session-context';
import { LogDialog } from './log-dialog';
import { useLocalName } from './names';
import { SampleDialog } from './sample-dialog';
import { CATEGORY_CODES } from './sample-form';
import { useSample } from './sample-queries';

/** What a material sample adds to its submittal, and where the physical sample is. */
export function SampleCard({
  projectId,
  submittal,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const { data, error, refetch } = useSample(user, projectId, submittal.id);
  const [open, setOpen] = useState<'details' | 'log'>();
  const close = () => {
    setOpen(undefined);
  };
  // Without details yet, whoever may change the draft may add them.
  const mayEdit = data ? data.actions.includes('edit') : submittal.actions.includes('edit');

  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <Heading level={2} className="text-lg">
          {t('sample.title')}
        </Heading>
        {data !== undefined && mayEdit && (
          <Button
            variant="secondary"
            onClick={() => {
              setOpen('details');
            }}
          >
            {t(data ? 'sample.edit' : 'sample.add')}
          </Button>
        )}
      </div>
      {data === undefined && !error && <Skeleton />}
      {error && !data && (
        <ErrorState
          title={t('sample.errorTitle')}
          error={error}
          headingLevel={3}
          onRetry={() => void refetch()}
        />
      )}
      {data === null && <p className="text-sm text-text-muted">{t('sample.none')}</p>}
      {data && <Details sample={data} />}
      {data && (
        <Log
          sample={data}
          onAdd={() => {
            setOpen('log');
          }}
        />
      )}
      {open === 'details' && data !== undefined && (
        <SampleDialog
          projectId={projectId}
          submittalId={submittal.id}
          rowVersion={submittal.rowVersion}
          saved={data}
          onClose={close}
        />
      )}
      {open === 'log' && (
        <LogDialog projectId={projectId} submittalId={submittal.id} onClose={close} />
      )}
    </Card>
  );
}

function Details({ sample: { sample, names } }: { readonly sample: MaterialSample }) {
  const { t, i18n } = useTranslation('document-control');
  const name = useLocalName();
  const category = CATEGORY_CODES.find((code) => code === sample.categoryCode);
  const isArabic = i18n.resolvedLanguage === 'ar';
  const format = useFormatters();
  const rows: readonly (readonly [term: string, value: string | null])[] = [
    [
      t('sample.material'),
      (isArabic ? sample.materialNameAr : sample.materialNameEn) ??
        sample.materialNameEn ??
        sample.materialNameAr,
    ],
    [t('sample.field.manufacturer'), sample.manufacturer],
    [t('sample.field.model'), sample.model],
    [t('sample.field.colourFinish'), sample.colourFinish],
    [t('sample.field.supplierName'), sample.supplierName],
    [
      t('sample.field.countryOfOrigin'),
      sample.countryOfOrigin && format.country(sample.countryOfOrigin),
    ],
    [t('sample.field.boqItemRef'), sample.boqItemRef],
    [
      t('sample.field.categoryCode'),
      category ? t(`sample.category.${category}`) : sample.categoryCode,
    ],
    [t('sample.field.systemCode'), t(`sample.system.${sample.systemCode}`)],
    [t('sample.field.sampleKind'), t(`sample.kind.${sample.sampleKind}`)],
    [t('sample.field.responsibleOrganisationId'), name(names.responsibleOrganisation)],
    [
      t('sample.field.usage'),
      sample.appliesProjectWide
        ? t('sample.field.appliesProjectWide')
        : names.usageLocations.map(name).join(t('sample.listSeparator')) || null,
    ],
    // Short terms: a long one would squeeze every value in this narrow column.
    // The reviewer's answer takes the named approval out of use, so it is said on the card.
    [t('sample.term.replaces'), names.replaces],
    [
      t('sample.term.certificate'),
      t(sample.testCertificateExpected ? 'sample.certificate.follows' : 'sample.certificate.none'),
    ],
    [
      t('sample.term.prices'),
      t(sample.photosPriceFreeConfirmed ? 'sample.prices.confirmed' : 'sample.prices.open'),
    ],
  ];
  return (
    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
      {rows.map(
        ([term, value]) =>
          value !== null && (
            <div key={term} className="contents">
              <dt className="text-sm text-text-muted">{term}</dt>
              <dd className="break-words">
                <bdi>{value}</bdi>
              </dd>
            </div>
          ),
      )}
    </dl>
  );
}

function Log({
  sample: { log, actions },
  onAdd,
}: {
  readonly sample: MaterialSample;
  readonly onAdd: () => void;
}) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  return (
    <div className="mt-4 border-t border-divider pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Heading level={3} className="text-base">
          {t('sample.log.title')}
        </Heading>
        {actions.includes('log') && (
          <Button variant="secondary" onClick={onAdd}>
            {t('sample.log.add')}
          </Button>
        )}
      </div>
      {log.length === 0 ? (
        <p className="mt-2 text-sm text-text-muted">{t('sample.log.none')}</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-2">
          {log.map((entry) => (
            <li key={entry.id}>
              <span className="block font-medium">
                <bdi>{entry.description}</bdi>
              </span>
              <span className="text-sm text-text-muted">
                <bdi>{entry.location}</bdi> · {format.date(new Date(entry.receivedOn))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
