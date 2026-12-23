import type { SubmittalDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../../components/ui';
import { useCan } from '../../../shell/permissions';
import { useSignedInUser } from '../../auth/session-context';
import { SUBMITTAL_PERMISSIONS } from '../permissions';
import { canBeSent } from './may-send';
import { SendDialog } from './send-dialog';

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
  const subcontractorId = submittal.subcontractorOrganisationId;
  if (
    !can(SUBMITTAL_PERMISSIONS.send) ||
    !canBeSent(submittal, user.organisationId) ||
    subcontractorId === null
  ) {
    return null;
  }
  return (
    <>
      <Button
        className="self-start"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('submittals.send.open')}
      </Button>
      {isOpen && (
        <SendDialog
          projectId={projectId}
          submittal={submittal}
          subcontractorId={subcontractorId}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}
