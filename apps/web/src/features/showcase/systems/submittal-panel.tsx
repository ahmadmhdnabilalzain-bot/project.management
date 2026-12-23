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
import { useSystemsData, type SpecifiedSystem } from './data';
import { comparisonOf } from './model';
import { MAKER_TONE, useWords } from './words';
import { StatusPill } from '../ui';

/**
 * The example data of the revision that is open, and of no other: the submittal by its number, or
 * else by its title, and its revision by its place, since the data counts from 0.
 */
function revisionOf(systems: readonly SpecifiedSystem[], open: SubmittalPanelProps) {
  const all = systems.flatMap((system) =>
    system.submissions.map((submission) => ({ system, submission })),
  );
  const match =
    all.find(({ submission }) => submission.number === open.reference) ??
    all.find(
      ({ submission }) => submission.title === open.titleEn || submission.title_ar === open.titleAr,
    );
  const revision = match?.submission.revisions[open.revisionNo - 1];
  return match && revision ? { system: match.system, revision } : undefined;
}

export function SubmittalPanel({ reference, titleEn, titleAr, revisionNo }: SubmittalPanelProps) {
  const words = useWords();
  const { t, number, pick } = words;
  const { systems } = useSystemsData();
  const projectId = useProjectId() ?? '';
  const viewer = useViewer();
  const found = revisionOf(systems, { reference, titleEn, titleAr, revisionNo });
  if (!found || !viewer) return null;
  const { system, revision } = found;
  const { summary, maker } = comparisonOf(system, revision);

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
          <bdi>{revision.maker}</bdi>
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
