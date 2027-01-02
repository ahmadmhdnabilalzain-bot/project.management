/** A Play button for a recording in a list of files, with the player under the row. */
import { mediaKindOf, type AttachmentResponse } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, ErrorState } from '../../components/ui';
import { withNamespace } from '../../i18n/lazy-namespace';
import ar from '../../locales/ar/media.json';
import en from '../../locales/en/media.json';
import { useSignedInUser } from '../auth/session-context';
import { useFileLink } from '../submittals/file-queries';
import { MediaPlayer } from './media-player';

interface PlayRecordingProps {
  readonly projectId: string;
  readonly file: Pick<AttachmentResponse, 'id' | 'filename' | 'contentType' | 'status'>;
}

/** Mounted only once asked for, so no link is requested before then. */
function Opened({ projectId, file }: PlayRecordingProps) {
  const { t } = useTranslation('media');
  const user = useSignedInUser();
  const link = useFileLink(user, projectId, file.id);
  const kind = mediaKindOf(file.contentType);
  const retry = () => void link.refetch();
  if (kind === undefined) return null;
  if (link.error && !link.data) {
    return (
      <ErrorState title={t('failedTitle')} error={link.error} onRetry={retry} headingLevel={3} />
    );
  }
  return link.data ? (
    <MediaPlayer
      url={link.data.download.url}
      kind={kind}
      contentType={file.contentType}
      name={file.filename}
      onRetry={retry}
    />
  ) : (
    <p role="status" className="text-text-muted">
      {t('loading')}
    </p>
  );
}

function Toggle({ projectId, file }: PlayRecordingProps) {
  const { t } = useTranslation('media');
  const [isOpen, setOpen] = useState(false);
  if (file.status !== 'clean' || mediaKindOf(file.contentType) === undefined) return null;
  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        aria-expanded={isOpen}
        aria-label={t(isOpen ? 'closeNamed' : 'playNamed', { name: file.filename })}
        onClick={() => {
          setOpen(!isOpen);
        }}
      >
        {t(isOpen ? 'close' : 'play')}
      </Button>
      {isOpen && (
        <div className="order-last w-full">
          <Opened projectId={projectId} file={file} />
        </div>
      )}
    </>
  );
}

export const PlayRecording = withNamespace('media', { en, ar }, Toggle);
