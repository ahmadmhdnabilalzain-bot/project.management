import {
  ACTION_CHECK_RESULTS,
  type ActionCheckResult,
  type MeetingActionDetailResponse,
} from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextArea, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { siteToday } from '../meetings/site-time';
import { CommandError, isOvertaken } from './command-error';
import { useActionStep } from './queries';

interface Props {
  readonly projectId: string;
  readonly action: MeetingActionDetailResponse;
  /** Reporting done asks only for what was done; a check asks what was found. */
  readonly step: 'reportDone' | 'check';
  readonly onClose: () => void;
}

/**
 * One step on one action, sent against the version the person was looking at. If the action moved
 * meanwhile the server refuses, what was typed stays, and the next send is on what is shown.
 */
export function CheckDialog({ projectId, action, step, onClose }: Props) {
  const { t } = useTranslation('meeting-actions');
  const user = useSignedInUser();
  const command = useActionStep(user, projectId, action.id);
  const form = useId();
  const [seen, setSeen] = useState(action.rowVersion);
  const [result, setResult] = useState<ActionCheckResult | ''>('');
  const [note, setNote] = useState('');
  const [next, setNext] = useState('');
  const [isTried, setTried] = useState(false);
  const isCheck = step === 'check';
  const isGone = !action.actions.includes(step);
  const isBehind = command.error !== null && isOvertaken(command.error);
  // Only accepting what was reported done goes without a word.
  const needsNote = !isCheck || result !== 'done' || action.status !== 'reported_done';
  const hasNextDay = isCheck && (result === 'partly' || result === 'not_done');
  const missing = {
    result: isCheck && result === '',
    note: needsNote && note.trim() === '',
  };

  const send = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (missing.result || missing.note) return;
    const rowVersion = isBehind ? action.rowVersion : seen;
    setSeen(rowVersion);
    const said = note.trim();
    command.mutate(
      result === '' || !isCheck
        ? { step: 'reportDone', rowVersion, body: { note: said } }
        : {
            step: 'check',
            rowVersion,
            body: {
              result,
              note: said === '' ? null : said,
              nextCheckOn: hasNextDay && next !== '' ? next : null,
              meetingId: null,
            },
          },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog
      isOpen
      title={t(`step.${step}`)}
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
        {isCheck && (
          <Select
            label={t('dialog.result')}
            required
            placeholder={t('dialog.choose')}
            value={result}
            error={isTried && missing.result ? t('dialog.resultNeeded') : undefined}
            onChange={(event) => {
              setResult(ACTION_CHECK_RESULTS.find((one) => one === event.target.value) ?? '');
            }}
            options={ACTION_CHECK_RESULTS.map((one) => ({ value: one, label: t(`result.${one}`) }))}
          />
        )}
        <TextArea
          label={t('dialog.note')}
          hint={t('dialog.noPrices')}
          required={needsNote}
          maxLength={500}
          value={note}
          error={isTried && missing.note ? t('dialog.noteNeeded') : undefined}
          onChange={(event) => {
            setNote(event.target.value);
          }}
        />
        {hasNextDay && (
          <TextField
            type="date"
            label={t('dialog.next')}
            min={siteToday() > action.dueOn ? siteToday() : action.dueOn}
            value={next}
            onChange={(event) => {
              setNext(event.target.value);
            }}
          />
        )}
        {isGone && (
          <p role="alert" className="text-sm text-critical">
            {t('dialog.gone')}
          </p>
        )}
        {!isGone && isBehind && (
          <p role="alert" className="text-sm text-critical">
            {t('dialog.changed')}
          </p>
        )}
        {command.error && !isBehind && <CommandError error={command.error} />}
      </form>
    </Dialog>
  );
}
