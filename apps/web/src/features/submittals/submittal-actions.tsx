import type { SubmittalAction, SubmittalDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, type ButtonVariant } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError, isOvertaken } from './command-error';
import { DraftDialog } from './draft-dialog';
import { useRevisionFiles } from './file-queries';
import { useSubmittalCommand, type SubmittalCommand } from './submittal-queries';

/** The order the buttons stand in, and how much each stands out. */
const BUTTONS: readonly (readonly [SubmittalAction, ButtonVariant])[] = [
  ['submit', 'primary'],
  ['startRevision', 'primary'],
  ['edit', 'secondary'],
  ['recall', 'secondary'],
  ['withdraw', 'danger'],
];

/** What the server says the caller may do now. The screen offers these and guesses nothing. */
export function SubmittalActions({
  projectId,
  submittal,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  // The record as it was when the person was asked: trying again sends the same version under the
  // same key, so a request whose answer was lost is replayed and never made twice.
  const [asking, setAsking] = useState<{
    readonly command: SubmittalCommand;
    readonly submittal: SubmittalDetail;
  }>();
  const asked = asking?.command;
  const [isEditing, setEditing] = useState(false);
  const command = useSubmittalCommand(user, projectId);
  const files = useRevisionFiles(user, projectId, submittal.revisionId);
  const close = () => {
    setAsking(undefined);
    command.reset();
  };

  return (
    <>
      {BUTTONS.filter(([action]) => submittal.actions.includes(action)).map(([action, variant]) => (
        <Button
          key={action}
          variant={variant}
          onClick={() => {
            if (action === 'edit') setEditing(true);
            else setAsking({ command: action, submittal });
          }}
        >
          {t(`submittals.action.${action}`)}
        </Button>
      ))}
      <Dialog
        isOpen={asked !== undefined}
        title={asked ? t(`submittals.action.${asked}`) : ''}
        description={asked ? t(`submittals.confirm.${asked}`) : ''}
        onClose={close}
        footer={
          asking && (
            <>
              <Button variant="secondary" onClick={close}>
                {t('submittals.cancel')}
              </Button>
              <Button
                variant={asking.command === 'withdraw' ? 'danger' : 'primary'}
                disabled={isOvertaken(command.error)}
                isLoading={command.isPending}
                onClick={() => {
                  command.mutate(asking, { onSuccess: close });
                }}
              >
                {t(`submittals.action.${asking.command}`)}
              </Button>
            </>
          )
        }
      >
        {command.error && <CommandError error={command.error} files={files.data ?? []} />}
      </Dialog>
      <DraftDialog
        projectId={projectId}
        submittal={submittal}
        isOpen={isEditing}
        onClose={() => {
          setEditing(false);
        }}
      />
    </>
  );
}
