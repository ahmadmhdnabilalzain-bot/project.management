import { PROJECT_STAGE_VALUES, type StageView } from '@pm/contracts';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, ErrorState, Skeleton } from '../../components/ui';
import { withNamespace } from '../../i18n/lazy-namespace';
import { useSignedInUser } from '../auth/session-context';
import { stageStrings } from './namespace';
import { StageDialog } from './stage-dialog';
import { useStage } from './stage-queries';

/** The server's way of saying that this person has no seat that shows the stage. */
const isNotShown = (error: unknown) =>
  error instanceof ApiError && (error.status === 403 || error.status === 404);

/**
 * For the project's home: the same section, and only while there is a move this person may make.
 * The set-up pages are closed to most of the people who may move a stage.
 */
function ToMove({ projectId }: { readonly projectId: string }) {
  const stage = useStage(useSignedInUser(), projectId);
  return stage.data?.mayOpen ? <Section projectId={projectId} /> : null;
}

/** Where the project stands, what comes next, and the move for the one who may make it. */
function Section({ projectId }: { readonly projectId: string }) {
  const { t } = useTranslation('project-stage');
  const heading = useId();
  const stage = useStage(useSignedInUser(), projectId);

  return (
    <section
      aria-labelledby={heading}
      className="flex flex-col items-start gap-2 border-b border-divider pb-6"
    >
      <h2 id={heading} className="text-lg font-semibold">
        {t('title')}
      </h2>
      {stage.isPending ? (
        <Skeleton />
      ) : isNotShown(stage.error) ? (
        <p className="text-text-muted">{t('notShown')}</p>
      ) : stage.data === undefined ? (
        <ErrorState error={stage.error} headingLevel={3} onRetry={() => void stage.refetch()} />
      ) : (
        <Standing projectId={projectId} view={stage.data} />
      )}
    </section>
  );
}

function Standing({ projectId, view }: { readonly projectId: string; readonly view: StageView }) {
  const { t } = useTranslation('project-stage');
  const [isMoving, setMoving] = useState(false);
  const at = PROJECT_STAGE_VALUES.indexOf(view.stage);
  const next = PROJECT_STAGE_VALUES[at + 1];

  return (
    <>
      <p className="flex flex-wrap items-baseline gap-x-3">
        <span className="text-xl font-semibold">{t(`name.${view.stage}`)}</span>
        <span className="text-sm text-text-muted">
          {t('position', { at: at + 1, of: PROJECT_STAGE_VALUES.length })}
        </span>
      </p>
      {next !== undefined && next !== 'appointment' && (
        <p className="max-w-prose">
          <span className="font-medium">{t('next', { stage: t(`name.${next}`) })}</span>{' '}
          {t(`opens.${next}`)}
        </p>
      )}
      {view.mayOpen ? (
        <Button
          variant="secondary"
          onClick={() => {
            setMoving(true);
          }}
        >
          {t('move')}
        </Button>
      ) : (
        <p className="max-w-prose text-sm text-text-muted">{t('who')}</p>
      )}
      {isMoving && (
        <StageDialog
          projectId={projectId}
          from={view.stage}
          onClose={() => {
            setMoving(false);
          }}
        />
      )}
    </>
  );
}

export const StageSection = withNamespace('project-stage', stageStrings, Section);
export const StageToMove = withNamespace('project-stage', stageStrings, ToMove);
