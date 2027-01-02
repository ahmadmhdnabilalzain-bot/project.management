import type { EotClaimDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, type ButtonVariant } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError, isOvertaken } from '../contracts/command-error';
import { DraftDialog } from './draft-dialog';
import './locale-types';
import { useClaimCommand, type ClaimCommand } from './queries';

/** The order the buttons stand in, and how much each stands out. */
const BUTTONS: readonly (readonly [EotClaimDetail['actions'][number], ButtonVariant])[] = [
  ['submit', 'primary'],
  ['edit', 'secondary'],
  ['withdraw', 'danger'],
];

/** What the server says the caller may do now. The screen offers these and guesses nothing. */
export function ClaimActions({
  projectId,
  claim,
}: {
  readonly projectId: string;
  readonly claim: EotClaimDetail;
}) {
  const { t } = useTranslation('eot');
  // The record as it was when the person was asked, so that trying again sends the same version.
  const [asking, setAsking] = useState<{ command: ClaimCommand; claim: EotClaimDetail }>();
  const [isEditing, setEditing] = useState(false);
  return (
    <>
      {BUTTONS.filter(([action]) => claim.actions.includes(action)).map(([action, variant]) => (
        <Button
          key={action}
          variant={variant}
          onClick={() => {
            if (action === 'edit') setEditing(true);
            else setAsking({ command: action, claim });
          }}
        >
          {t(`action.${action}`)}
        </Button>
      ))}
      {asking && (
        <CommandDialog
          projectId={projectId}
          {...asking}
          onClose={() => {
            setAsking(undefined);
          }}
        />
      )}
      {isEditing && (
        <DraftDialog
          projectId={projectId}
          claim={claim}
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
    </>
  );
}

function CommandDialog({
  projectId,
  command,
  claim,
  onClose,
}: {
  readonly projectId: string;
  readonly command: ClaimCommand;
  readonly claim: EotClaimDetail;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('eot');
  const user = useSignedInUser();
  const send = useClaimCommand(user, projectId);
  return (
    <Dialog
      isOpen
      title={t(`action.${command}`)}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            variant={command === 'withdraw' ? 'danger' : 'primary'}
            isLoading={send.isPending}
            disabled={send.error !== null && isOvertaken(send.error)}
            onClick={() => {
              send.mutate({ command, claim }, { onSuccess: onClose });
            }}
          >
            {t(`action.${command}`)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {send.error && <CommandError error={send.error} />}
        <p>{t(`confirm.${command}`)}</p>
      </div>
    </Dialog>
  );
}
