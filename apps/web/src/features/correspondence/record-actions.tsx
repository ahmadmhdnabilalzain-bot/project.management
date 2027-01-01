import type { CorrespondenceAction, CorrespondenceDetail } from '@pm/contracts';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, type ButtonVariant } from '../../components/ui';
import { CommandDialog } from './command-dialog';
import { DraftDialog } from './draft-dialog';
import type { Command } from './queries';
import { RECORD_PATH } from './register-page';

/** The order the buttons stand in, and how much each stands out. */
const BUTTONS: readonly (readonly [CorrespondenceAction, ButtonVariant])[] = [
  ['send', 'primary'],
  ['acknowledge', 'primary'],
  ['reply', 'secondary'],
  ['stateEffect', 'secondary'],
  ['close', 'secondary'],
  ['edit', 'secondary'],
  ['void', 'danger'],
];

/** What the server says the caller may do now. The screen offers these and guesses nothing. */
export function RecordActions({
  projectId,
  record,
}: {
  readonly projectId: string;
  readonly record: CorrespondenceDetail;
}) {
  const { t } = useTranslation('document-control');
  const navigate = useNavigate();
  // The record as it was when the person was asked, so that trying again sends the same version.
  const [asking, setAsking] = useState<{ command: Command; record: CorrespondenceDetail }>();
  const [writing, setWriting] = useState<'edit' | 'reply'>();
  return (
    <>
      {BUTTONS.filter(([action]) => record.actions.includes(action)).map(([action, variant]) => (
        <Button
          key={action}
          variant={variant}
          onClick={() => {
            if (action === 'edit' || action === 'reply') setWriting(action);
            else setAsking({ command: action, record });
          }}
        >
          {t(`correspondence.action.${action}`)}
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
      {writing && (
        <DraftDialog
          projectId={projectId}
          {...(writing === 'edit' ? { record } : { answers: record })}
          onClose={() => {
            setWriting(undefined);
          }}
          onSaved={(saved) => {
            void navigate({
              to: RECORD_PATH,
              params: { projectId, correspondenceId: saved.id },
            });
          }}
        />
      )}
    </>
  );
}
