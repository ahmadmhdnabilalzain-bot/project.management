/**
 * The head of a project's front page: the greeting and what waits for the person on one side, and
 * the pane with the four stages of the project on the other.
 */
import type { StageView } from '@pm/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  GlassPane,
  Slab,
  StageLine,
  StageRing,
  Waits,
  type Stage,
  type StageState,
} from '../../components/ui/daylight';

const PARTS = ['design', 'tender', 'construction', 'handover'] as const;
/** The stages of the API, gathered into the four a client thinks in. */
const PART_OF: Record<StageView['stage'], (typeof PARTS)[number]> = {
  appointment: 'design',
  design: 'design',
  tender: 'tender',
  award: 'tender',
  construction: 'construction',
  handover: 'handover',
};

export function Hero({
  intro,
  stage,
  children,
}: {
  readonly intro: ReactNode;
  readonly stage: StageView['stage'] | undefined;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation('overview');
  const at = stage ? PARTS.indexOf(PART_OF[stage]) : -1;
  const stateOf = (index: number): StageState =>
    index < at ? 'done' : index === at ? 'now' : 'open';
  const stages: Stage[] = PARTS.map((id, index) => ({
    id,
    label: t(`stage.${id}`),
    state: stateOf(index),
  }));
  return (
    <div className="daylight grid items-start gap-8 lg:grid-cols-[minmax(0,7fr)_minmax(20rem,5fr)]">
      <div className="flex min-w-0 flex-col gap-8">
        {intro}
        {children}
      </div>
      {at >= 0 && (
        <GlassPane label={t('hero.where')} className="flex flex-col gap-4">
          <p className="text-sm text-text-muted">{t('hero.where')}</p>
          <StageRing
            stages={stages}
            label={t('facts.stage', { stage: t(`stage.${PARTS[at] ?? 'design'}`) })}
          />
          <StageLine stages={stages} />
        </GlassPane>
      )}
    </div>
  );
}

/** What the person is asked to act on: what came back to their company, else what waits for it. */
export function HeroWaits({
  count,
  isReturned,
  late,
  to,
}: {
  readonly count: number;
  readonly isReturned: boolean;
  readonly late: number;
  readonly to: string;
}) {
  // What came back has no late date of its own here: another item's lateness would be read as its.
  const found = isReturned ? { view: 'all', state: 'returned,rejected' } : undefined;
  const { t } = useTranslation('overview');
  const title = isReturned ? 'hero.returned' : count > 0 ? 'hero.waits' : 'hero.none';
  return (
    <Waits title={t(title, { count })} isWaiting={count > 0}>
      {count > 0 && (
        <>
          {!isReturned && (
            <p className="text-text-muted">
              {late > 0 ? t('figure.lateAmong', { count: late }) : t('figure.noneLate')}
            </p>
          )}
          <Slab to={to} {...(found && { search: found })}>
            {t('hero.see')}
          </Slab>
        </>
      )}
    </Waits>
  );
}
