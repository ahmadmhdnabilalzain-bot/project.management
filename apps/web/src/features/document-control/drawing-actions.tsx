import type { DrawingDetail, DrawingRevision } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';
import { useDrawingOptions, useMoveRevision } from './add-queries';
import { ConstructionIssueDialog } from './construction-issue-dialog';
import { useRefusedFile } from './drawing-queries';
import { RevisionUpload } from './revision-upload';
import { ShareDialog } from './share-dialog';

type Open = 'next' | 'files' | 'share' | 'publish' | 'construction' | undefined;

/**
 * What the company that originates a drawing does with it: the next revision, its files, sending it
 * for review, publishing it and issuing it for construction. The server decides each again.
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
  // Issuing for construction hands out no file, so a refused upload does not hold it back.
  const mayIssue =
    isOwn && can('drawing:publish') && drawing.actions.includes('issue-for-construction');
  if (!mayRevise && !mayFile && !mayShare && !publishable && !mayIssue && refused === undefined) {
    return null;
  }
  const close = () => {
    setOpen(undefined);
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
        {mayIssue && (
          <Button
            variant="secondary"
            onClick={() => {
              setOpen('construction');
            }}
          >
            {t('construction.open')}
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
      {open === 'construction' && (
        <ConstructionIssueDialog projectId={projectId} drawing={drawing} onClose={close} />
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
                  move.mutate({ revision }, { onSuccess: close });
                }}
              >
                {t('publish.confirm')}
              </Button>
            </>
          }
        >
          {move.error && <ErrorState title={t('publish.failed')} error={move.error} />}
        </Dialog>
      )}
    </div>
  );
}
