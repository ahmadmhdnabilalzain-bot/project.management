import {
  type DrawingDetail,
  type DrawingRevision,
  isForConstruction,
  mayBeIssuedForTender,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';
import { useDrawingOptions, useMoveRevision } from './add-queries';
import { useRefusedFile } from './drawing-queries';
import { RevisionUpload } from './revision-upload';
import { ShareDialog } from './share-dialog';

type Open = 'next' | 'files' | 'share' | 'publish' | undefined;

/**
 * What the company that originates a drawing does with it: the next revision, its files, sending it
 * for review and publishing it. The server decides each again.
 */
export function DrawingActions({
  projectId,
  drawing,
  revision,
}: {
  readonly projectId: string;
  readonly drawing: DrawingDetail;
  readonly revision: DrawingRevision | undefined;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const can = useCan();
  const isOwn = drawing.originatorOrgId === user.organisationId && drawing.status !== 'void';
  const mayAdd = isOwn && can('drawing:create');
  const options = useDrawingOptions(user, projectId, mayAdd);
  const move = useMoveRevision(user, projectId, drawing.id);
  const [open, setOpen] = useState<Open>();
  const [isForTender, setForTender] = useState(false);
  const refused = useRefusedFile(user, projectId, drawing, revision);

  const inProgress = drawing.revisions.some(
    (entry) => entry.container === 'wip' || entry.container === 'shared',
  );
  const mayRevise = mayAdd && !inProgress;
  const mayFile = mayAdd && revision?.container === 'wip';
  // Nothing goes out without a checked file.
  const lacksFile = refused !== undefined && refused.fileLeft !== 'ready';
  const mayShare =
    !lacksFile && isOwn && can('drawing:submit') && revision?.actions.includes('share');
  const publishable =
    !lacksFile && isOwn && can('drawing:publish') && revision?.actions.includes('publish')
      ? revision
      : undefined;
  if (!mayRevise && !mayFile && !mayShare && !publishable && refused === undefined) {
    return null;
  }
  const close = () => {
    setOpen(undefined);
    setForTender(false);
    move.reset();
  };

  return (
    <div className="mb-4 flex flex-col gap-3">
      {refused !== undefined && (
        <div
          role="alert"
          className="flex flex-col items-start gap-3 rounded-card border border-critical-line bg-critical-tint p-4"
        >
          <p>
            <bdi dir="ltr">{refused.name}</bdi>{' '}
            {t(refused.reason === 'encrypted' ? 'add.encrypted' : 'add.infected')}
          </p>
          {mayFile && (
            <Button
              variant="secondary"
              onClick={() => {
                setOpen('files');
              }}
            >
              {t('refused.upload')}
            </Button>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {mayShare && (
          <Button
            onClick={() => {
              setOpen('share');
            }}
          >
            {t('share.open')}
          </Button>
        )}
        {publishable && (
          <Button
            variant={mayShare ? 'secondary' : 'primary'}
            onClick={() => {
              setOpen('publish');
            }}
          >
            {t('publish.open', { code: publishable.code })}
          </Button>
        )}
        {mayFile && refused === undefined && (
          <Button
            variant="secondary"
            onClick={() => {
              setOpen('files');
            }}
          >
            {t('revise.files')}
          </Button>
        )}
        {mayRevise && (
          <Button
            variant="secondary"
            onClick={() => {
              setOpen('next');
            }}
          >
            {t('revise.next')}
          </Button>
        )}
      </div>
      {(open === 'next' || open === 'files') && options.data && (
        <RevisionUpload
          key={open}
          projectId={projectId}
          drawing={drawing}
          {...(open === 'files' && revision ? { revision } : {})}
          acceptsDxf={options.data.acceptsDxf}
          onDone={close}
        />
      )}
      {open === 'share' && revision && options.data && (
        <ShareDialog
          revision={revision}
          recipients={options.data.recipients}
          move={move}
          onClose={close}
        />
      )}
      {open === 'publish' && revision && (
        <Dialog
          isOpen
          onClose={close}
          title={t('publish.title', { code: revision.code })}
          description={
            drawing.currentRevision
              ? t('publish.replaces', { code: drawing.currentRevision.code })
              : t('publish.first')
          }
          footer={
            <>
              <Button variant="ghost" onClick={close}>
                {t('revise.cancel')}
              </Button>
              <Button
                isLoading={move.isPending}
                onClick={() => {
                  move.mutate({ revision, issueForTender: isForTender }, { onSuccess: close });
                }}
              >
                {t('publish.confirm')}
              </Button>
            </>
          }
        >
          {mayBeIssuedForTender(drawing.drawingType) && (
            <TenderChoice drawing={drawing} checked={isForTender} onChange={setForTender} />
          )}
          {move.error && <ErrorState title={t('publish.failed')} error={move.error} />}
        </Dialog>
      )}
    </div>
  );
}

/** The mark for a tender, or why this publish cannot carry it. */
function TenderChoice({
  drawing,
  checked,
  onChange,
}: {
  readonly drawing: DrawingDetail;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const { t } = useTranslation('document-control');
  const current = drawing.currentRevision;
  if (current !== null && isForConstruction(current)) {
    return (
      <p className="text-sm text-text-muted">
        {t('publish.forTenderClosed', { code: current.code })}
      </p>
    );
  }
  return (
    <label className="flex min-h-11 items-start gap-3">
      <input
        type="checkbox"
        className="mt-1 size-5 accent-accent"
        checked={checked}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      <span className="flex flex-col">
        <span>{t('publish.forTender')}</span>
        <span className="text-sm text-text-muted">{t('publish.forTenderHint')}</span>
      </span>
    </label>
  );
}
