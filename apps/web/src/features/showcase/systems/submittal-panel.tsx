/**
 * "Specified and submitted" on the real review page of a submittal: what the comparison of the
 * same submittal says, with the way to it. Nothing when the example data does not know it.
 */
import { Link } from '@tanstack/react-router';
import type { SubmittalPanelProps } from '../../../config/showcase-shell';
import { Card } from '../../../components/ui/card';
import { useProjectId } from '../../../shell/use-project-id';
import { PreviewMark } from '../ui/preview-mark';
import { showcaseHref } from '../ui/record-link';
import { useViewer } from '../viewer';
import { useSystemsData } from './data';
import { comparisonOf, roundsOf } from './model';
import { MAKER_TONE, useWords } from './words';
import { StatusPill } from '../ui';

export function SubmittalPanel({ reference, titleEn, titleAr }: SubmittalPanelProps) {
  const words = useWords();
  const { t, number, pick } = words;
  const { systems } = useSystemsData();
  const projectId = useProjectId() ?? '';
  const viewer = useViewer();
  const found = systems
    .flatMap((system) => roundsOf(system).map((round) => ({ system, round })))
    .filter(
      ({ round }) =>
        round.submission.number === reference ||
        round.submission.title === titleEn ||
        round.submission.title_ar === titleAr,
    )
    .at(-1);
  if (!found || !viewer) return null;
  const { system, round } = found;
  const { summary, maker } = comparisonOf(system, round.revision);

  return (
    <Card title={t('panel.title')} actions={<PreviewMark />}>
      <div className="flex flex-col items-start gap-2">
        <p className="font-medium">{pick(system.title, system.title_ar)}</p>
        <p className="text-sm text-text-muted">
          {t('sheet.summary', {
            deviates: number(summary.deviates),
            missing: number(summary.missing),
            judge: number(summary.judge),
            met: number(summary.complies + summary.better),
          })}
        </p>
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <bdi>{round.revision.maker}</bdi>
          <StatusPill tone={MAKER_TONE[maker]}>{t(`maker.${maker}`)}</StatusPill>
        </p>
        <Link
          to={showcaseHref(projectId, `systems/systems/${system.id}`)}
          className="text-accent-text underline"
        >
          {t('panel.open')}
        </Link>
      </div>
    </Card>
  );
}
