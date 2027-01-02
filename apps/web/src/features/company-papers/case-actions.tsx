import {
  PRO_CASE_COMMANDS,
  PRO_CASE_MOVES,
  type ProCaseCommand,
  type ProCaseDetailResponse,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, ErrorState, Select, TextArea } from '../../components/ui';
import { isLiveCase } from './case-words';
import { FormDialog } from './form-dialog';
import { usePros, type useCaseChanges } from './pro-case-queries';
import { useCompany } from './queries';

type Changes = ReturnType<typeof useCaseChanges>;

/** The moves this person may make from here. The server decides again. */
export function CaseActions({
  found,
  changes,
}: {
  readonly found: ProCaseDetailResponse;
  readonly changes: Changes;
}) {
  const { t } = useTranslation('company-papers');
  const { may } = useCompany();
  const [asking, setAsking] = useState<ProCaseCommand>();
  const [isAssigning, setAssigning] = useState(false);
  const commands = PRO_CASE_COMMANDS.filter((command) => {
    const move = PRO_CASE_MOVES[command];
    return (
      may(move.by === 'pro' ? 'pro_case:process' : 'pro_case:assign') &&
      move.from.includes(found.status)
    );
  });
  const mayAssign = may('pro_case:assign') && isLiveCase(found.status);
  if (commands.length === 0 && !mayAssign) return null;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {commands.map((command) => (
          <Button
            key={command}
            variant={command === 'cancel' || command === 'block' ? 'secondary' : 'primary'}
            disabled={changes.move.isPending}
            onClick={() => {
              changes.move.reset();
              if (PRO_CASE_MOVES[command].needsNote) setAsking(command);
              else changes.move.mutate({ command });
            }}
          >
            {t(`cases.commands.${command}`)}
          </Button>
        ))}
        {mayAssign && (
          <Button
            variant="secondary"
            onClick={() => {
              changes.assign.reset();
              setAssigning(true);
            }}
          >
            {t('cases.assign')}
          </Button>
        )}
      </div>
      {changes.move.error !== null && asking === undefined && (
        <ErrorState
          title={t('failed')}
          description={t('notSaved')}
          error={changes.move.error}
          headingLevel={2}
        />
      )}
      {asking && (
        <ReasonDialog
          command={asking}
          changes={changes}
          onClose={() => {
            setAsking(undefined);
          }}
        />
      )}
      {isAssigning && (
        <AssignDialog
          found={found}
          changes={changes}
          onClose={() => {
            setAssigning(false);
          }}
        />
      )}
    </>
  );
}

function ReasonDialog({
  command,
  changes,
  onClose,
}: {
  readonly command: ProCaseCommand;
  readonly changes: Changes;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('company-papers');
  const [note, setNote] = useState('');
  const [isTried, setTried] = useState(false);
  return (
    <FormDialog
      title={t(`cases.commands.${command}`)}
      submitLabel={t('cases.confirm')}
      isSaving={changes.move.isPending}
      error={changes.move.error}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (note.trim() === '') return;
        changes.move.mutate({ command, note: note.trim() }, { onSuccess: onClose });
      }}
    >
      <TextArea
        label={t('cases.reason')}
        hint={t('cases.noteHint')}
        required
        maxLength={1000}
        value={note}
        error={isTried && note.trim() === '' ? t('required') : undefined}
        onChange={(event) => {
          setNote(event.target.value);
        }}
      />
    </FormDialog>
  );
}

function AssignDialog({
  found,
  changes,
  onClose,
}: {
  readonly found: ProCaseDetailResponse;
  readonly changes: Changes;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('company-papers');
  const pros = usePros();
  const [chosen, setChosen] = useState(found.assignedProUserId ?? '');
  return (
    <FormDialog
      title={t('cases.assignTitle')}
      submitLabel={t('cases.assignSave')}
      isSaving={changes.assign.isPending}
      isBlocked={pros.data === undefined}
      error={changes.assign.error ?? pros.error}
      onClose={onClose}
      onSubmit={() => {
        changes.assign.mutate(chosen === '' ? null : chosen, { onSuccess: onClose });
      }}
    >
      <Select
        label={t('cases.pro')}
        placeholder={t('cases.pool')}
        value={chosen}
        // The first option hands the case back, so it must be choosable.
        options={(pros.data ?? []).map((pro) => ({ value: pro.userId, label: pro.name }))}
        onChange={(event) => {
          setChosen(event.target.value);
        }}
      />
    </FormDialog>
  );
}
