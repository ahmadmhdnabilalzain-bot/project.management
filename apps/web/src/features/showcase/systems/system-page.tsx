/** One system: what was specified beside what is offered, the maker, and the course of the review. */
import { Card } from '../../../components/ui/card';
import { NotFoundPage } from '../../../routes/not-found-page';
import { useProjectId } from '../../../shell/use-project-id';
import { LinkedRecords, ShowcaseHeader, StatusPill } from '../ui';
import { showcaseHref } from '../ui/record-link';
import { useUrlState } from '../ui/url-state';
import { About, Deviation, VendorCard } from './cards';
import { Compared, Requirements } from './clauses';
import { Course } from './course';
import { useSystemsData, type SpecifiedSystem } from './data';
import { roundsOf, standingOf, type Standing } from './model';
import { STATE_TONE, useWords } from './words';

export function SystemPage({ systemId }: { readonly systemId: string }) {
  const { systems } = useSystemsData();
  const system = systems.find((s) => s.id === systemId);
  return system ? <SystemView key={system.id} system={system} /> : <NotFoundPage />;
}

function SystemView({ system }: { readonly system: SpecifiedSystem }) {
  const words = useWords();
  const { t, pick } = words;
  const projectId = useProjectId() ?? '';
  const [url] = useUrlState();
  const standing = standingOf(system);
  const rounds = roundsOf(system);
  const asked = rounds.findIndex((round) => round.key === url['round']);
  const index = asked === -1 ? rounds.length - 1 : asked;
  const round = rounds[index];

  return (
    <div className="flex flex-col gap-4">
      <ShowcaseHeader
        title={pick(system.title, system.title_ar)}
        breadcrumbs={[
          { label: t('systems'), to: showcaseHref(projectId, 'systems/systems') },
          { label: system.section },
        ]}
        subtitle={
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill tone={STATE_TONE[standing.state]}>
              {t(`state.${standing.state}`)}
            </StatusPill>
            <span className="text-sm text-text-muted">
              {t('about.section', { section: system.section })}
            </span>
          </div>
        }
      />
      <Turn standing={standing} />
      {round && <Deviation round={round} />}
      {round ? (
        <Compared system={system} rounds={rounds} index={index} />
      ) : (
        <Requirements system={system} />
      )}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <VendorCard system={system} round={round} />
        <About system={system} standing={standing} />
      </div>
      {rounds.length > 0 && <Course rounds={rounds} />}
      <LinkedRecords refId={`systems/systems/${system.id}`} />
    </div>
  );
}

/** Whose turn it is and by when, above everything else. */
function Turn({ standing }: { readonly standing: Standing }) {
  const words = useWords();
  const { t } = words;
  return (
    <Card>
      <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-semibold">{t(`turn.${standing.state}`)}</span>
        {standing.actor !== 'none' && (
          <span className="text-text-muted">
            {t('col.actor')}: {words.actor(standing.actor)}
          </span>
        )}
        {standing.dueDate !== undefined && standing.dueDay !== undefined && (
          <span className={standing.lateDays > 0 ? 'font-medium text-critical' : 'text-text-muted'}>
            {words.date(standing.dueDate)} ({words.distance(standing.dueDay)})
          </span>
        )}
      </p>
    </Card>
  );
}
