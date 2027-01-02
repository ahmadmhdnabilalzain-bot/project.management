import type { Print, SubmittalDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../../components/ui';
import { useCan } from '../../../shell/permissions';
import { useSignedInUser } from '../../auth/session-context';
import { useSaveAttachment } from '../document-queries';
import { SUBMITTAL_PERMISSIONS } from '../permissions';
import { CommandError } from '../command-error';
import { canBeSent } from './may-send';
import { PrintDialog } from './print-dialog';
import { usePrintPack } from './print-queries';
import { sendableFiles } from './send-files';

/** Beside the send: the same answer handed over on paper, as one file. */
export function PrintButton({
  projectId,
  submittal,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const can = useCan();
  const [isOpen, setOpen] = useState(false);
  const [print, setPrint] = useState<Print>();
  if (
    !can(SUBMITTAL_PERMISSIONS.send) ||
    !canBeSent(submittal, user.organisationId) ||
    sendableFiles(submittal).length === 0
  ) {
    return null;
  }
  return (
    <>
      <Button
        className="self-start"
        variant="secondary"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('submittals.print.open')}
      </Button>
      {print && <Pack projectId={projectId} print={print} />}
      {isOpen && (
        <PrintDialog
          projectId={projectId}
          submittal={submittal}
          onClose={() => {
            setOpen(false);
          }}
          onPrinted={(made) => {
            setPrint(made);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

/** The file of the hand-over just recorded: waited for, then downloaded. */
function Pack({ projectId, print }: { readonly projectId: string; readonly print: Print }) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const pack = usePrintPack(user, projectId, print.transmittalId);
  const save = useSaveAttachment(projectId);
  const attachmentId = pack.data?.packAttachmentId;
  const failure = pack.data?.packFailure;
  if (failure) {
    return (
      <p role="alert" className="max-w-72 text-sm text-danger">
        {t(`submittals.print.failed.${failure}`, { ref: print.transmittalRef })}
      </p>
    );
  }
  return (
    <div className="flex max-w-72 flex-col items-start gap-2">
      <p role="status" className="text-sm">
        {t(attachmentId ? 'submittals.print.ready' : 'submittals.print.making', {
          ref: print.transmittalRef,
        })}
      </p>
      {attachmentId ? (
        <Button
          isLoading={save.isPending}
          onClick={() => {
            save.mutate(attachmentId);
          }}
        >
          {t('submittals.print.download')}
        </Button>
      ) : (
        (pack.isGivenUp || pack.isError) && (
          <Button variant="secondary" onClick={() => void pack.refetch()}>
            {t('submittals.print.checkAgain')}
          </Button>
        )
      )}
      {save.error && <CommandError error={save.error} />}
    </div>
  );
}
