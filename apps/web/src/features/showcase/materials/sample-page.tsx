import type { ReactNode } from 'react';
import { type Fact, Facts, LinkedRecords, ShowcaseHeader, StatusPill } from '../ui';
import { DeliveryRegister } from './deliveries-page';
import type { Material } from './model';
import { MaterialPill, Picture, SubmittalLink } from './parts';
import { mayOpenSubmittal, seesRecordsOf } from './rules';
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
  const { t, viewer, checks, deliveries, nameOf, nameIn, date, pick } = records;
  const { record } = material;
  const own = checks.filter((check) => check.material === material.id);
  const came = deliveries.filter(
    (d) => d.material === material.id && viewer && seesRecordsOf(d.buyer_company, viewer),
  );
  const facts: Fact[] = [
    { label: t('field.ref'), value: <bdi>{material.ref}</bdi> },
    { label: t('field.maker'), value: <bdi>{material.maker}</bdi> },
    { label: t('field.model'), value: <bdi>{material.model}</bdi> },
    {
      label: t('field.spec'),
      value: <bdi>{`${material.spec_section} · ${material.spec_title}`}</bdi>,
    },
    { label: t('field.used'), value: <bdi>{pick(material.used_in, material.used_in_ar)}</bdi> },
    { label: t('field.supplier'), value: <bdi>{nameOf(material.supplier_company)}</bdi> },
    { label: t('field.responsible'), value: <bdi>{nameOf(material.responsible_company)}</bdi> },
    { label: t('field.reviewer'), value: <bdi>{nameOf(material.reviewer_company)}</bdi> },
    {
      label: t('field.submittal'),
      value: record ? (
        <>
          <SubmittalLink
            record={record}
            isOpen={viewer !== undefined && mayOpenSubmittal(material, record, viewer)}
          />{' '}
          · {t('field.round', { round: record.revision })}
        </>
      ) : (
        t('status.to_be_submitted')
      ),
    },
    ...(record?.submitted_date === undefined
      ? []
      : [{ label: t('field.submitted'), value: date(record.submitted_date) }]),
    ...(record?.answered_date === undefined
      ? []
      : [{ label: t('field.decided'), value: date(record.answered_date) }]),
    ...(material.note === null
      ? []
      : [
          {
            label: t('field.note'),
            value: <bdi>{pick(material.note, material.note_ar ?? material.note)}</bdi>,
          },
        ]),
  ];
  return (
    <div className="flex flex-col gap-6">
      <ShowcaseHeader
        title={nameIn(material)}
        subtitle={
          <p className="flex flex-wrap items-center gap-2">
            <MaterialPill status={material.status} t={t} />
            {material.open_choice && (
              <span className="text-sm text-text-muted">
                {pick(material.open_choice, material.open_choice_ar ?? material.open_choice)}
              </span>
            )}
          </p>
        }
        breadcrumbs={[
          { label: t('pages.samples'), to: 'materials/samples' },
          { label: material.ref },
        ]}
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start">
        <Picture name={material.picture} alt={nameIn(material)} />
        <Facts facts={facts} />
      </div>
      <Section title={t('sample.properties')}>
        <Facts
          facts={material.properties.map((p) => ({
            // The data names a property in English; the words file has both.
            label: t(`property.${p.label}` as 'property.Size', { defaultValue: p.label }),
            value: <bdi>{pick(p.value, p.value_ar ?? p.value)}</bdi>,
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
              <bdi>{pick(check.location, check.location_ar)}</bdi> ·{' '}
              <bdi>{pick(check.note, check.note_ar)}</bdi>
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
                  <bdi>{pick(certificate.title, certificate.title_ar)}</bdi>
                </span>
                <bdi>{certificate.number}</bdi>
                <bdi dir="ltr" className="text-text-muted">
                  {certificate.standard}
                </bdi>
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
