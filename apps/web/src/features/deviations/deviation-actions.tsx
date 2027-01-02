import { DEVIATION_SEVERITIES, type DeviationDetail } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Dialog,
  Select,
  TextArea,
  TextField,
  type ButtonVariant,
} from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError, isOvertaken } from '../contracts/command-error';
import { DraftDialog } from './draft-dialog';
import './locale-types';
import { useDeviationCommand, type DeviationCommand } from './queries';

/** The order the buttons stand in, and how much each stands out. */
const BUTTONS: readonly (readonly [DeviationDetail['actions'][number], ButtonVariant])[] = [
  ['start_assessment', 'primary'],
  ['edit', 'secondary'],
  ['supersede', 'secondary'],
  ['withdraw', 'danger'],
];

/** What the server says the caller may do now. The screen offers these and guesses nothing. */
export function DeviationActions({
  projectId,
  deviation,
}: {
  readonly projectId: string;
  readonly deviation: DeviationDetail;
}) {
  const { t } = useTranslation('deviations');
  // The record as it was when the person was asked, so that trying again sends the same version.
  const [asking, setAsking] = useState<{
    command: DeviationCommand;
    deviation: DeviationDetail;
  }>();
  const [isEditing, setEditing] = useState(false);
  return (
    <>
      {BUTTONS.filter(([action]) => deviation.actions.includes(action)).map(([action, variant]) => (
        <Button
          key={action}
          variant={variant}
          onClick={() => {
            if (action === 'edit') setEditing(true);
            else setAsking({ command: action, deviation });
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
          deviation={deviation}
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
  deviation,
  onClose,
}: {
  readonly projectId: string;
  readonly command: DeviationCommand;
  readonly deviation: DeviationDetail;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('deviations');
  const user = useSignedInUser();
  const send = useDeviationCommand(user, projectId);
  const form = useId();
  const affectsId = useId();
  const [reason, setReason] = useState('');
  const [severity, setSeverity] = useState(deviation.severity);
  const [affects, setAffects] = useState(deviation.affectsAuthorityApproval);
  const [clause, setClause] = useState('');
  const [isTried, setTried] = useState(false);
  const isStart = command === 'start_assessment';

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (!isStart && reason.trim() === '') return;
    const body = isStart
      ? {
          severity,
          affectsAuthorityApproval: affects,
          ...(clause.trim() === '' ? {} : { specSectionRef: clause.trim() }),
        }
      : { reason: reason.trim() };
    send.mutate({ command, deviation, body }, { onSuccess: onClose });
  };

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
            type="submit"
            form={form}
            variant={command === 'withdraw' ? 'danger' : 'primary'}
            isLoading={send.isPending}
            disabled={send.error !== null && isOvertaken(send.error)}
          >
            {t(`action.${command}`)}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {send.error && <CommandError error={send.error} />}
        <p>{t(`confirm.${command}`)}</p>
        {isStart ? (
          <>
            <Select
              label={t('column.severity')}
              options={DEVIATION_SEVERITIES.map((value) => ({
                value,
                label: t(`severity.${value}`),
              }))}
              value={severity}
              onChange={(event) => {
                const found = DEVIATION_SEVERITIES.find((known) => known === event.target.value);
                setSeverity(found ?? severity);
              }}
            />
            {deviation.specSectionRef === null && (
              <TextField
                label={t('field.clause')}
                maxLength={100}
                value={clause}
                onChange={(event) => {
                  setClause(event.target.value);
                }}
              />
            )}
            <label htmlFor={affectsId} className="flex min-h-11 items-center gap-2">
              <input
                id={affectsId}
                type="checkbox"
                className="size-5 accent-accent"
                checked={affects}
                onChange={(event) => {
                  setAffects(event.target.checked);
                }}
              />
              {t('field.affects')}
            </label>
          </>
        ) : (
          <TextArea
            label={t('field.reason')}
            hint={t('noMoney')}
            required
            rows={3}
            maxLength={4000}
            value={reason}
            error={isTried && reason.trim() === '' ? t('formError.required') : undefined}
            onChange={(event) => {
              setReason(event.target.value);
            }}
          />
        )}
      </form>
    </Dialog>
  );
}
