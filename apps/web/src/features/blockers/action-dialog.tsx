import type { BlockerDetail, BlockerDirectory, BlockerStep } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextArea, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError, isOvertaken } from './command-error';
import { dubaiToday, useNames } from './names';
import { useStep } from './queries';

/** What each step asks for. A note is offered where it is not required. */
const FIELDS: Readonly<
  Record<BlockerStep, { date?: 'optional' | 'required'; text: 'note' | 'noteRequired' | 'reason' }>
> = {
  acknowledge: { date: 'optional', text: 'note' },
  resolve: { text: 'note' },
  confirm: { text: 'note' },
  reopen: { text: 'noteRequired' },
  escalate: { text: 'note' },
  redate: { date: 'required', text: 'note' },
  cancel: { text: 'reason' },
  reassign: { text: 'reason' },
};

interface ActionDialogProps {
  readonly projectId: string;
  readonly blocker: BlockerDetail;
  readonly directory: BlockerDirectory | undefined;
  readonly step: BlockerStep;
  readonly onClose: () => void;
}

/**
 * One step on one blocker. It is sent against the version the person was looking at: if someone
 * else moved the blocker meanwhile, the server refuses, what was typed stays, and the person is
 * told to look before sending again.
 */
export function ActionDialog({ projectId, blocker, directory, step, onClose }: ActionDialogProps) {
  const { t } = useTranslation('blockers');
  const names = useNames(directory);
  const user = useSignedInUser();
  const command = useStep(user, projectId, blocker.id);
  const form = useId();
  const [seen, setSeen] = useState(blocker.rowVersion);
  const [text, setText] = useState('');
  const [date, setDate] = useState(blocker.expectedClearDate ?? '');
  const [company, setCompany] = useState('');
  const [isTried, setTried] = useState(false);
  // A date named while acknowledging sets the date: only who may `redate` is asked for one.
  const asksDate = step !== 'acknowledge' || blocker.actions.includes('redate');
  const fields: (typeof FIELDS)[BlockerStep] = asksDate
    ? FIELDS[step]
    : { text: FIELDS[step].text };
  const isGone = !blocker.actions.includes(step);
  const isBehind = command.error !== null && isOvertaken(command.error);
  const isReason = fields.text === 'reason';

  const missing = {
    text: fields.text !== 'note' && text.trim() === '',
    date: fields.date === 'required' && date === '',
    company: step === 'reassign' && company === '',
  };

  const send = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (Object.values(missing).some(Boolean)) return;
    // After a refusal the person has seen that it changed, so the next send is on what is shown.
    const rowVersion = isBehind ? blocker.rowVersion : seen;
    setSeen(rowVersion);
    command.mutate(
      {
        step,
        rowVersion,
        body: {
          ...(text.trim() === '' ? {} : { [isReason ? 'reason' : 'note']: text.trim() }),
          ...(fields.date && date !== '' ? { expectedClearDate: date } : {}),
          ...(step === 'reassign' ? { blockingOrgId: company } : {}),
        },
      },
      { onSuccess: onClose },
    );
  };

  const choices = (directory?.companies ?? []).filter(
    (one) =>
      one.canBeNamed &&
      ![blocker.ownerOrgId, blocker.blockedOrgId, blocker.blockingOrgId].includes(
        one.organisationId,
      ),
  );

  return (
    <Dialog
      isOpen
      title={t(`action.${step}`)}
      description={t(`explain.${step}`)}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('dialog.close')}
          </Button>
          <Button type="submit" form={form} isLoading={command.isPending} disabled={isGone}>
            {t(isBehind ? 'dialog.sendNewest' : 'dialog.send')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={send} className="flex flex-col gap-3">
        {step === 'reassign' && (
          <Select
            label={t('dialog.company')}
            required
            placeholder={t('dialog.choose')}
            value={company}
            error={isTried && missing.company ? t('dialog.companyNeeded') : undefined}
            onChange={(event) => {
              setCompany(event.target.value);
            }}
            options={choices.map((one) => ({ value: one.organisationId, label: names.pick(one) }))}
          />
        )}
        {fields.date && (
          <TextField
            type="date"
            label={t('dialog.date')}
            required={fields.date === 'required'}
            min={dubaiToday()}
            value={date}
            error={isTried && missing.date ? t('dialog.dateNeeded') : undefined}
            onChange={(event) => {
              setDate(event.target.value);
            }}
          />
        )}
        <TextArea
          label={t(isReason ? 'dialog.reason' : 'dialog.note')}
          hint={t('dialog.noPrices')}
          required={fields.text !== 'note'}
          maxLength={4000}
          value={text}
          error={
            isTried && missing.text
              ? t(isReason ? 'dialog.reasonNeeded' : 'dialog.noteNeeded')
              : undefined
          }
          onChange={(event) => {
            setText(event.target.value);
          }}
        />
        {isGone ? (
          <p role="alert" className="text-sm text-critical">
            {t('dialog.gone')}
          </p>
        ) : (
          isBehind && (
            <p role="alert" className="text-sm text-critical">
              {t('dialog.changed')}
            </p>
          )
        )}
        {command.error && !isBehind && <CommandError error={command.error} />}
      </form>
    </Dialog>
  );
}
