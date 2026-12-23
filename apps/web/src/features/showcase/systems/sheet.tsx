/** The comparison of the latest submission on one printable sheet. */
import './sheet.css';
import { Link } from '@tanstack/react-router';
import { Button, buttonStyles } from '../../../components/ui/button';
import { NotFoundPage } from '../../../routes/not-found-page';
import { useProjectId } from '../../../shell/use-project-id';
import { ShowcaseHeader } from '../ui';
import { showcaseHref } from '../ui/record-link';
import { PRODUCT_NAME } from '../../../brand';
import { useLanguage } from '../../../i18n/use-language';
import { useSystemsData, type SpecifiedSystem } from './data';
import { standingOf } from './model';
import { useWords } from './words';

export function SheetPage({ systemId }: { readonly systemId: string }) {
  const { systems } = useSystemsData();
  const system = systems.find((s) => s.id === systemId);
  return system ? <Sheet system={system} /> : <NotFoundPage />;
}

const cell = 'border border-divider-strong px-2 py-1 align-top text-start';

function Sheet({ system }: { readonly system: SpecifiedSystem }) {
  const words = useWords();
  const language = useLanguage();
  const { t, pick, number } = words;
  const { nameOf } = useSystemsData();
  const projectId = useProjectId() ?? '';
  const { round, comparison, state } = standingOf(system);
  const name = pick(system.title, system.title_ar);
  const facts: readonly (readonly [string, string])[] = [
    [t('about.section', { section: system.section }), name],
    [t('about.contractor'), nameOf(system.contractor_company)],
    [t('about.reviewer'), nameOf(system.reviewer_company)],
    [t('about.engineer'), nameOf(system.engineer)],
    [t('col.state'), t(`state.${state}`)],
    ...(round && comparison
      ? ([
          [
            t('course.revision'),
            `${round.submission.number} rev ${String(round.revision.revision)}`,
          ],
          [t('course.submitted'), words.date(round.revision.submitted_date)],
          [
            t('maker.offered'),
            `${round.revision.maker} (${t(`maker.${comparison.maker}`)}), ${round.revision.model}`,
          ],
        ] as const)
      : []),
  ];

  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader title={t('sheet.title', { system: name })} />
      <div className="flex flex-wrap gap-2">
        <Button
          onClick={() => {
            window.print();
          }}
        >
          {t('sheet.print')}
        </Button>
        <Link
          to={showcaseHref(projectId, `systems/systems/${system.id}`)}
          className={buttonStyles('secondary')}
        >
          {t('sheet.back')}
        </Link>
      </div>
      <article
        aria-label={t('sheet.title', { system: name })}
        className="spec-sheet rounded-card border border-card-line bg-surface p-6 text-text shadow-elev-1"
      >
        <header className="mb-4 flex flex-wrap items-baseline justify-between gap-2 border-b border-divider-strong pb-2">
          <p className="text-lg font-semibold">{PRODUCT_NAME[language]}</p>
          <p className="text-sm">Larkspur Heights Tower</p>
        </header>
        <dl className="mb-4 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          {facts.map(([term, value]) => (
            <div key={term} className="flex gap-2">
              <dt className="text-text-muted">{term}:</dt>
              <dd className="font-medium">
                <bdi>{value}</bdi>
              </dd>
            </div>
          ))}
        </dl>
        {comparison && (
          <>
            <p className="mb-2 text-sm font-medium">
              {t('sheet.summary', {
                deviates: number(comparison.summary.deviates),
                missing: number(comparison.summary.missing),
                judge: number(comparison.summary.judge),
                met: number(comparison.summary.complies + comparison.summary.better),
              })}
            </p>
            <div
              role="region"
              aria-label={t('comparison')}
              tabIndex={0}
              className="overflow-x-auto"
            >
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr>
                    {(['clause', 'asked', 'offered', 'result'] as const).map((column) => (
                      <th key={column} scope="col" className={cell}>
                        {t(`col.${column}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {comparison.clauses.map(({ requirement, offered, verdict }) => {
                    const comment = round?.revision.comments.find(
                      (c) => c.clause === requirement.clause,
                    );
                    return (
                      <tr key={requirement.clause}>
                        <td className={cell}>
                          <span className="me-2 tabular-nums">{requirement.clause}</span>
                          {pick(requirement.text.en, requirement.text.ar)}
                          {comment && (
                            <p className="font-medium">
                              {t('comment')}: {pick(comment.en, comment.ar)}
                            </p>
                          )}
                        </td>
                        <td className={cell}>{words.required(requirement)}</td>
                        <td className={cell}>
                          {words.offered(offered)}
                          {offered?.page !== undefined && (
                            <div className="text-xs">
                              {t('offer.page', { page: number(offered.page) })}
                            </div>
                          )}
                        </td>
                        <td className={cell}>{t(`verdict.${verdict}`)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
        <p className="mt-4 text-xs text-text-muted">{t('sheet.note')}</p>
      </article>
    </div>
  );
}
