import { DECISION_DUE_REASONS, type DecisionAction, type DecisionDetail } from '@pm/contracts';
import { useNavigate } from '@tanstack/react-router';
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
import { isOvertaken } from '../submittals/command-error';
import { languageOf, useBilingual } from './decision-text';
import { DraftDialog } from './draft-dialog';
import { useDecisionCommand, type DecisionCommand } from './queries';
import { RECORD_PATH } from './register-page';
import { SaveError } from './save-error';

/** The order the buttons stand in, and how much each stands out. */
const BUTTONS: readonly (readonly [DecisionAction, ButtonVariant])[] = [
  ['submit', 'primary'],
  ['answer', 'primary'],
  ['edit', 'secondary'],
  ['return', 'secondary'],
  ['supersede', 'secondary'],
  ['withdraw', 'danger'],
];

/** What the server says the caller may do now. The screen offers these and guesses nothing. */
export function DecisionActions({
  projectId,
  decision,
}: {
  readonly projectId: string;
  readonly decision: DecisionDetail;
}) {
  const { t } = useTranslation('decisions');
  // The record as it was when the person was asked, so that trying again sends the same version.
  const [asking, setAsking] = useState<{ command: DecisionCommand; decision: DecisionDetail }>();
  const [isEditing, setEditing] = useState(false);
  return (
    <>
      {BUTTONS.filter(([action]) => decision.actions.includes(action)).map(([action, variant]) => (
        <Button
          key={action}
          variant={variant}
          onClick={() => {
            if (action === 'edit') setEditing(true);
            else setAsking({ command: action, decision });
          }}
        >
          {t(`action.${action}`)}
        </Button>
      ))}
      {asking && (
        <CommandDialog
          projectId={projectId}
          {...asking}
          current={decision}
          onTakeLatest={() => {
            setAsking({ command: asking.command, decision });
          }}
          onClose={() => {
            setAsking(undefined);
          }}
        />
      )}
      {isEditing && (
        <DraftDialog
          projectId={projectId}
          decision={decision}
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
  decision,
  current,
  onTakeLatest,
  onClose,
}: {
  readonly projectId: string;
  readonly command: DecisionCommand;
  /** The version the person was asked about, and the one that is sent. */
  readonly decision: DecisionDetail;
  readonly current: DecisionDetail;
  readonly onTakeLatest: () => void;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('decisions');
  const user = useSignedInUser();
  const navigate = useNavigate();
  const pick = useBilingual();
  const send = useDecisionCommand(user, projectId);
  const form = useId();
  const [text, setText] = useState('');
  const [option, setOption] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [dueReason, setDueReason] = useState('');
  const [isTried, setTried] = useState(false);

  const isChoice = command === 'answer' && decision.responseKind === 'choice';
  const needsText =
    command === 'return' || command === 'withdraw' || (command === 'answer' && !isChoice);
  const note = text.trim();
  const isMissing =
    (needsText && note === '') ||
    (isChoice && option === '') ||
    (command === 'supersede' && (dueDate === '' || dueReason === ''));
  const required = (value: string) =>
    isTried && value === '' ? t('formError.required') : undefined;

  const bodyOf = (): object => {
    const written = note === '' ? {} : { note, noteLang: languageOf(note) };
    switch (command) {
      case 'answer':
        return isChoice ? { selectedOptionId: option, ...written } : written;
      case 'return':
        return { comment: note };
      case 'withdraw':
        return { reason: note };
      case 'supersede':
        return { dueDate, dueReasonCode: dueReason };
      case 'submit':
        return {};
    }
  };
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (isMissing) return;
    send.mutate(
      { command, decision, body: bodyOf() },
      {
        onSuccess: (saved) => {
          onClose();
          // Replacing starts a new draft: the person goes on there.
          if (command === 'supersede') {
            void navigate({ to: RECORD_PATH, params: { projectId, decisionId: saved.id } });
          }
        },
      },
    );
  };

  return (
    <Dialog
      isOpen
      title={t(`dialog.${command}`)}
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
            // An approval needs a signature, and signing is not ready: the API refuses every one.
            disabled={command === 'answer' || (send.error !== null && isOvertaken(send.error))}
          >
            {t(`send.${command}`)}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {send.error && (
          <SaveError
            error={send.error}
            onTakeLatest={
              current.actions.includes(command)
                ? () => {
                    onTakeLatest();
                    send.reset();
                  }
                : undefined
            }
          />
        )}
        <p>{t(`confirm.${command}`, { company: decision.addressedOrganisationName })}</p>
        {isChoice && (
          <fieldset className="flex flex-col">
            <legend className="mb-1 font-medium">{t('yourChoice')}</legend>
            {decision.options.map((candidate) => (
              <label key={candidate.id} className="flex min-h-11 items-center gap-2">
                <input
                  type="radio"
                  name={`${form}-option`}
                  className="size-5 shrink-0 accent-accent"
                  checked={option === candidate.id}
                  onChange={() => {
                    setOption(candidate.id);
                  }}
                />
                <bdi>{pick(candidate.labelEn, candidate.labelAr)}</bdi>
              </label>
            ))}
            {required(option) && (
              <p role="alert" className="text-sm text-critical">
                {required(option)}
              </p>
            )}
          </fieldset>
        )}
        {(command === 'answer' || command === 'return' || command === 'withdraw') && (
          <TextArea
            label={t(isChoice ? 'input.note' : `input.${command}`)}
            required={needsText}
            hint={t('noMoney')}
            rows={4}
            maxLength={4000}
            value={text}
            error={needsText ? required(note) : undefined}
            onChange={(event) => {
              setText(event.target.value);
            }}
          />
        )}
        {command === 'supersede' && (
          <>
            <TextField
              label={t('field.dueDate')}
              required
              type="date"
              value={dueDate}
              error={required(dueDate)}
              onChange={(event) => {
                setDueDate(event.target.value);
              }}
            />
            <Select
              label={t('field.dueReason')}
              required
              placeholder={t('choose')}
              options={DECISION_DUE_REASONS.map((key) => ({
                value: key,
                label: t(`dueReason.${key}`),
              }))}
              value={dueReason}
              error={required(dueReason)}
              onChange={(event) => {
                setDueReason(event.target.value);
              }}
            />
          </>
        )}
      </form>
    </Dialog>
  );
}
