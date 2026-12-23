import type { ReactNode } from 'react';
import { useProjectId } from '../../../shell/use-project-id';
import { type Fact, Facts, LinkedRecords, RecordLink, ShowcaseHeader, StatusPill } from '../ui';
import { showcaseHref } from '../ui/record-link';
import { DeliveryRegister } from './deliveries-page';
import type { Material } from './model';
import { MaterialPill, Picture } from './parts';
import { seesRecordsOf } from './rules';
import type { Records } from './use-materials';

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-medium">{title}</h2>
      {children}
    </section>
  );
}

export function SamplePage({
  material,
  records,
}: {
  readonly material: Material;
  readonly records: Records;
}) {
  const { t, viewer, materials, checks, deliveries, nameOf, nameIn, date } = records;
  const projectId = useProjectId() ?? '';
  const own = checks.filter((check) => check.material === material.id);
  const came = deliveries.filter(
    (d) => d.material === material.id && viewer && seesRecordsOf(d.buyer_company, viewer),
  );
  const next = materials.find((other) => other.id === material.replaced_by);
  const facts: Fact[] = [
    { label: t('field.ref'), value: <bdi>{material.ref}</bdi> },
    { label: t('field.maker'), value: <bdi>{material.maker}</bdi> },
    { label: t('field.model'), value: <bdi>{material.model}</bdi> },
    {
      label: t('field.spec'),
      value: <bdi>{`${material.spec_section} · ${material.spec_title}`}</bdi>,
    },
    { label: t('field.used'), value: <bdi>{material.used_in}</bdi> },
    { label: t('field.supplier'), value: <bdi>{nameOf(material.supplier_company)}</bdi> },
    { label: t('field.responsible'), value: <bdi>{nameOf(material.responsible_company)}</bdi> },
    { label: t('field.reviewer'), value: <bdi>{nameOf(material.reviewer_company)}</bdi> },
    {
      label: t('field.submittal'),
      value: (
        <>
          <bdi>{material.submittal_no}</bdi> · {t('field.round', { round: material.round })}
        </>
      ),
    },
    { label: t('field.submitted'), value: date(material.submitted_date) },
    ...(material.decided_date !== undefined && material.decided_by !== null
      ? [
          { label: t('field.decided'), value: date(material.decided_date) },
          { label: t('field.decidedBy'), value: <bdi>{nameOf(material.decided_by)}</bdi> },
        ]
      : []),
    ...(material.decision_note === null
      ? []
      : [{ label: t('field.note'), value: <bdi>{material.decision_note}</bdi> }]),
  ];
  return (
    <div className="flex flex-col gap-6">
      <ShowcaseHeader
        title={nameIn(material)}
        subtitle={
          <p>
            <MaterialPill status={material.status} t={t} />
          </p>
        }
        breadcrumbs={[
          { label: t('pages.samples'), to: showcaseHref(projectId, 'materials/samples') },
          { label: material.ref },
        ]}
      />
      {next && (
        <p>
          <RecordLink to={`materials/samples/${next.id}`}>
            {t('sample.replacedBy', { name: nameIn(next) })}
          </RecordLink>
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start">
        <Picture name={material.picture} alt={nameIn(material)} />
        <Facts facts={facts} />
      </div>
      <Section title={t('sample.properties')}>
        <Facts
          facts={material.properties.map((p) => ({
            // The data names a property in English; the words file has both.
            label: t(`property.${p.label}` as 'property.Size', { defaultValue: p.label }),
            value: <bdi>{p.value}</bdi>,
          }))}
        />
      </Section>
      <Section title={t('sample.checks')}>
        {own.length === 0 && <p className="text-text-muted">{t('sample.noChecks')}</p>}
        {own.map((check) => (
          <article key={check.id} className="flex flex-col items-start gap-2">
            <div className="grid w-full max-w-3xl grid-cols-2 gap-3">
              <figure className="flex flex-col gap-1 text-sm">
                <Picture name={material.picture} alt="" />
                <figcaption>{t('sample.approved')}</figcaption>
              </figure>
              <figure className="flex flex-col gap-1 text-sm">
                <Picture name={check.installed_picture} alt="" />
                <figcaption>{t('sample.installed')}</figcaption>
              </figure>
            </div>
            <StatusPill tone={check.result === 'matches' ? 'success' : 'danger'}>
              {t(`sample.${check.result}`)}
            </StatusPill>
            <p className="text-sm">
              <bdi>{check.location}</bdi> · <bdi>{check.note}</bdi>
            </p>
            <p className="text-sm text-text-muted">
              {t('sample.checkedBy', {
                name: nameOf(check.checked_by),
                date: date(check.checked_date),
              })}
            </p>
          </article>
        ))}
      </Section>
      <Section title={t('sample.certificates')}>
        {material.certificates.length === 0 ? (
          <p className="text-text-muted">{t('sample.noCertificates')}</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {material.certificates.map((certificate) => (
              <li key={certificate.number} className="flex flex-wrap items-center gap-3">
                <span className="font-medium">
                  <bdi>{certificate.title}</bdi>
                </span>
                <bdi>{certificate.number}</bdi>
                <span className="text-text-muted">
                  {t('sample.lab')}: <bdi>{nameOf(certificate.lab_company)}</bdi> ·{' '}
                  {date(certificate.issued_date)}
                </span>
                <StatusPill tone="success">{t('sample.passed')}</StatusPill>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title={t('sample.deliveries')}>
        {came.length === 0 ? (
          <p className="text-text-muted">{t('sample.noDeliveries')}</p>
        ) : (
          <DeliveryRegister rows={came} records={records} />
        )}
      </Section>
      <LinkedRecords refId={`materials/samples/${material.id}`} />
    </div>
  );
}
