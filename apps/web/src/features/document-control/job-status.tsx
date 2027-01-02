import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ErrorState } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import type { JobState } from './use-upload-drawings';

const DRAWING_PATH = '/projects/$projectId/document-control/drawings/$drawingId';

/** Where one drawing's upload stands, and why a file was turned away. */
export function JobStatus({
  projectId,
  state,
  isConverting = false,
  onRetry,
}: {
  readonly projectId: string;
  readonly state: JobState | undefined;
  /** Only a drawing file went up: there is no sheet until its PDF is made. */
  readonly isConverting?: boolean;
  readonly onRetry: () => void;
}) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  if (state === undefined) return null;
  if (state.state === 'failed') {
    return <ErrorState title={t('add.failed')} error={state.error} onRetry={onRetry} />;
  }
  if (state.state === 'running') {
    const { step, file } = state;
    return (
      <p role="status" className="text-sm text-text-muted">
        <bdi dir="ltr">{file}</bdi>{' '}
        {step?.step === 'sending'
          ? t('add.sending', { percent: format.number(Math.round(step.sent * 100)) })
          : step?.step === 'checking'
            ? t('add.checking')
            : t('add.registering')}
      </p>
    );
  }
  return (
    <div role="status" className="flex flex-col items-start gap-1 text-sm">
      {state.refused ? (
        <p className="font-medium text-critical">
          <bdi dir="ltr">{state.refused.filename}</bdi>{' '}
          {t(state.refused.refusalReason === 'encrypted' ? 'add.encrypted' : 'add.infected')}
        </p>
      ) : (
        <p>{t(isConverting ? 'add.doneDxf' : 'add.done')}</p>
      )}
      <Link
        to={DRAWING_PATH}
        params={{ projectId, drawingId: state.drawingId }}
        className="text-accent-text underline"
      >
        {t('add.open')}
      </Link>
    </div>
  );
}
