/** Beside the clauses: the deviation, the maker against the vendor list, and who is who. */
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { Card } from '../../../components/ui/card';
import { useProjectId } from '../../../shell/use-project-id';
import { AREAS } from '../areas';
import { RecordLink, StatusPill } from '../ui';
import { useSystemsData, type SpecifiedSystem } from './data';
import { comparisonOf, type Round, type Standing } from './model';
import { MAKER_TONE, useWords } from './words';

export function Deviation({ round }: { readonly round: Round }) {
  const { t, pick, date } = useWords();
  const deviation = round.revision.deviation;
  if (!deviation) return null;
  return (
    <Card title={t('deviation.title', { number: deviation.number })}>
      <div className="flex flex-col items-start gap-2">
        <StatusPill tone={deviation.status === 'accepted' ? 'success' : 'warning'}>
          {t(`deviation.${deviation.status}`)}
        </StatusPill>
        <p>{pick(deviation.en, deviation.ar)}</p>
        <p className="text-sm text-text-muted">
          {t('deviation.raised', { date: date(deviation.raised_date) })}
        </p>
      </div>
    </Card>
  );
}

export function VendorCard({
  system,
  round,
}: {
  readonly system: SpecifiedSystem;
  readonly round: Round | undefined;
}) {
  const words = useWords();
  const { t } = words;
  const comparison = round && comparisonOf(system, round.revision);
  return (
    <Card title={t('maker.title')}>
      {round && comparison && (
        <dl className="mb-3 grid gap-x-6 gap-y-2 sm:grid-cols-[minmax(0,max-content)_minmax(0,1fr)]">
          <dt className="text-sm text-text-muted">{t('maker.offered')}</dt>
          <dd className="flex flex-wrap items-center gap-2 font-medium">
            <bdi>{round.revision.maker}</bdi>
            <StatusPill tone={MAKER_TONE[comparison.maker]}>
              {t(`maker.${comparison.maker}`)}
            </StatusPill>
          </dd>
          <dt className="text-sm text-text-muted">{t('maker.model')}</dt>
          <dd>
            <bdi dir="ltr">{round.revision.model}</bdi>
          </dd>
          <dt className="text-sm text-text-muted">{t('maker.origin')}</dt>
          <dd>
            <bdi>{round.revision.origin}</bdi>
          </dd>
        </dl>
      )}
      <h3 className="text-sm text-text-muted">{t('maker.accepted')}</h3>
      <ul className="my-2 flex flex-col gap-1">
        {system.vendor_list.makers.map((maker) => (
          <li key={maker} className="font-medium">
            <bdi>{maker}</bdi>
            {maker === round?.revision.maker && (
              <span className="ms-2 text-sm text-text-muted">({t('maker.isOffered')})</span>
            )}
          </li>
        ))}
      </ul>
      <p className="text-sm text-text-muted">
        {system.vendor_list.or_equal ? t('maker.orEqual') : t('maker.noEqual')}
      </p>
    </Card>
  );
}

export function About({
  system,
  standing,
}: {
  readonly system: SpecifiedSystem;
  readonly standing: Standing;
}) {
  const words = useWords();
  const { t } = words;
  const { nameOf, systems } = useSystemsData();
  const projectId = useProjectId() ?? '';
  const submission = standing.round?.submission;
  const subcontractor = submission?.subcontractor_company ?? system.subcontractor_company;
  const rows: (readonly [string, ReactNode])[] = [
    [t('about.contractor'), <bdi key="c">{nameOf(system.contractor_company)}</bdi>],
    ...(subcontractor
      ? ([[t('about.subcontractor'), <bdi key="s">{nameOf(subcontractor)}</bdi>]] as const)
      : []),
    [t('about.reviewer'), <bdi key="r">{nameOf(system.reviewer_company)}</bdi>],
    [t('about.engineer'), <bdi key="e">{nameOf(system.engineer)}</bdi>],
    [t('about.fixedAt'), <StageLink key="f">{t('about.designStage')}</StageLink>],
    submission
      ? [t('about.site'), words.date(submission.required_on_site_date)]
      : [t('about.neededBy'), words.date(system.needed_by_date ?? '')],
    [
      t('about.drawings'),
      system.links.drawings.length === 0 ? (
        t('about.none')
      ) : (
        <ul key="d">
          {system.links.drawings.map((drawing) => (
            <li key={drawing}>
              <Link
                to={`/projects/${encodeURIComponent(projectId)}/document-control`}
                search={{ q: drawing }}
                className="text-accent-text underline"
              >
                <bdi dir="ltr">{drawing}</bdi>
              </Link>
            </li>
          ))}
        </ul>
      ),
    ],
    ...(system.links.submittals.length > 0
      ? ([
          [
            t('about.related'),
            <ul key="rel">
              {system.links.submittals.map((number) => {
                const holder = systems.find((other) =>
                  other.submissions.some((entry) => entry.number === number),
                );
                return (
                  <li key={number}>
                    {holder ? (
                      <RecordLink to={`systems/systems/${holder.id}`}>{number}</RecordLink>
                    ) : (
                      <Link
                        to={`/projects/${encodeURIComponent(projectId)}/document-control/submittals`}
                        search={{ view: 'all' }}
                        className="text-accent-text underline"
                      >
                        <bdi dir="ltr">{number}</bdi>
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>,
          ],
        ] as const)
      : []),
  ];

  return (
    <Card>
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[minmax(0,max-content)_minmax(0,1fr)]">
        {rows.map(([term, value]) => (
          <div key={term} className="contents">
            <dt className="text-sm text-text-muted">{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/** The stage pages are an area of their own; until it is there, the words stand without a link. */
function StageLink({ children }: { readonly children: string }) {
  const pages = AREAS.find((area) => area.id === 'stages')?.pages;
  const slug = (pages?.find((page) => page.slug === 'design') ?? pages?.[0])?.slug;
  return slug === undefined ? (
    <>{children}</>
  ) : (
    <RecordLink to={`stages/${slug}`} isWrapping>
      {children}
    </RecordLink>
  );
}
