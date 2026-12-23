import type { ReactNode } from 'react';
import { Badge, Heading } from '../../../components/ui';
import { useArea } from './context';
import { DeliveryTable } from './tables';
import type { Material } from './model';
import { AreaLink, Picture, StatusPill } from './parts';
import { seesRecordsOf } from './rules';

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="border-t border-divider pt-4">
      <Heading level={2} className="mb-3 text-lg">
        {title}
      </Heading>
      {children}
    </section>
  );
}

function Facts({ rows }: { readonly rows: readonly (readonly [string, ReactNode])[] }) {
  return (
    <dl className="grid grid-cols-[minmax(8rem,auto)_1fr] gap-x-4 gap-y-2 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-text-muted">{label}</dt>
          <dd>
            <bdi>{value}</bdi>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function SamplePage({ material }: { readonly material: Material }) {
  const { t, data, viewer, nameOf, nameIn, dateOf, text } = useArea();
  const checks = data.checks.filter((check) => check.material === material.id);
  const deliveries = data.deliveries.filter(
    (delivery) =>
      delivery.material === material.id && seesRecordsOf(delivery.buyer_company, viewer),
  );
  const next = data.materials.find((other) => other.id === material.replaced_by);
  const facts: (readonly [string, ReactNode])[] = [
    [t('field.ref'), material.ref],
    [t('field.maker'), material.maker],
    [t('field.model'), material.model],
    [t('field.spec'), `${material.spec_section} · ${material.spec_title}`],
    [t('field.used'), material.used_in],
    [t('field.supplier'), nameOf(material.supplier_company)],
    [t('field.responsible'), nameOf(material.responsible_company)],
    [t('field.reviewer'), nameOf(material.reviewer_company)],
    [
      t('field.submittal'),
      `${material.submittal_no} · ${t('field.round', { round: material.round })}`,
    ],
    [t('field.submitted'), dateOf(material.submitted_day)],
  ];
  if (material.decided_day !== null && material.decided_by !== null) {
    facts.push(
      [t('field.decided'), dateOf(material.decided_day)],
      [t('field.decidedBy'), nameOf(material.decided_by)],
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <AreaLink to={{ view: 'samples' }}>{t('sample.back')}</AreaLink>
      <div className="flex flex-wrap items-center gap-3">
        <Heading level={2} className="text-xl">
          <bdi>{nameIn(material)}</bdi>
        </Heading>
        <StatusPill status={material.status} />
        {next && (
          <AreaLink to={{ view: 'samples', item: next.id }}>
            {t('sample.replacedBy', { name: nameIn(next) })}
          </AreaLink>
        )}
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
        <Picture name={material.picture} alt={nameIn(material)} />
        <div className="flex flex-col gap-4">
          <Facts rows={facts} />
          {material.decision_note !== null && (
            <p className="rounded-card border border-info-line bg-info-tint p-3 text-sm">
              <span className="font-medium">{t('field.note')}: </span>
              <bdi>{text(material.decision_note)}</bdi>
            </p>
          )}
        </div>
      </div>
      <Section title={t('sample.properties')}>
        <Facts rows={material.properties.map((p) => [p.label, p.value] as const)} />
      </Section>
      <Section title={t('sample.checks')}>
        {checks.length === 0 && <p className="text-text-muted">{t('sample.noChecks')}</p>}
        {checks.map((check) => (
          <article key={check.id} className="flex flex-col gap-3">
            <div className="grid max-w-3xl grid-cols-2 gap-3">
              <figure className="flex flex-col gap-1 text-sm">
                <Picture name={material.picture} alt="" />
                <figcaption>{t('sample.approved')}</figcaption>
              </figure>
              <figure className="flex flex-col gap-1 text-sm">
                <Picture name={check.installed_picture} alt="" />
                <figcaption>{t('sample.installed')}</figcaption>
              </figure>
            </div>
            <p>
              <Badge tone={check.result === 'matches' ? 'success' : 'danger'}>
                {t(`sample.${check.result}`)}
              </Badge>
            </p>
            <p className="text-sm">
              <bdi>{check.location}</bdi> · <bdi>{text(check.note)}</bdi>
            </p>
            <p className="text-sm text-text-muted">
              {t('sample.checkedBy', {
                name: nameOf(check.checked_by),
                date: dateOf(check.checked_day),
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
                  {dateOf(certificate.issued_day)}
                </span>
                <Badge tone="success">{t('sample.passed')}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title={t('sample.deliveries')}>
        {deliveries.length === 0 ? (
          <p className="text-text-muted">{t('sample.noDeliveries')}</p>
        ) : (
          <DeliveryTable rows={deliveries} />
        )}
      </Section>
    </div>
  );
}
