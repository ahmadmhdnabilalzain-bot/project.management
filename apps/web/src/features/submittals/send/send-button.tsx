import type { SubmittalDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../../components/ui';
import { useCan } from '../../../shell/permissions';
import { useSignedInUser } from '../../auth/session-context';
import { SUBMITTAL_PERMISSIONS } from '../permissions';
import { canBeSent } from './may-send';
import { SendDialog } from './send-dialog';
import { sendableFiles } from './send-files';

/** On the answer, for who may send it on to the subcontractor of the work. */
export function SendButton({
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
  const [wasSent, setSent] = useState(false);
  const subcontractorId = submittal.subcontractorOrganisationId;
  if (
    !can(SUBMITTAL_PERMISSIONS.send) ||
    !canBeSent(submittal, user.organisationId) ||
    subcontractorId === null ||
    // A round that made no document, a contractor's own check for one, has nothing to send.
    sendableFiles(submittal).length === 0
  ) {
    return null;
  }
  return (
    <>
      <Button
        className="self-start"
        onClick={() => {
          setSent(false);
          setOpen(true);
        }}
      >
        {t('submittals.send.open')}
      </Button>
      {wasSent && (
        <p role="status" className="max-w-72 text-sm">
          {t('submittals.send.recorded')}
        </p>
      )}
      {isOpen && (
        <SendDialog
          projectId={projectId}
          submittal={submittal}
          subcontractorId={subcontractorId}
          onSent={() => {
            setSent(true);
          }}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}
