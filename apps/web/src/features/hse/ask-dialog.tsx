import type { PermitDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextArea, TextField } from '../../components/ui';
import { atSite } from '../quality/names';
import { useSlotTime } from '../quality/slot-time';
import { CommandError } from './command-error';
import type { Asking } from './permit-actions';
import type { PermitCommand } from './permit-commands';

interface Answers {
  readonly words: string;
  readonly day: string;
  readonly time: string;
  readonly other: string;
  readonly isConfirmed: boolean;
}

const EMPTY: Answers = { words: '', day: '', time: '17:00', other: '', isConfirmed: false };
const WORDED: readonly Asking[] = ['acknowledge', 'suspend', 'close', 'return'];
const CONFIRMED: readonly Asking[] = ['submit', 'close', 'requestRenewal', 'renew'];

/** What the person is asked before an action: the reason, the new end, a confirmation. */
export function AskDialog({
  asking,
  permit,
  isBusy,
  error,
  onClose,
  onRun,
}: {
  readonly asking: Asking;
  readonly permit: PermitDetail;
  readonly isBusy: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  readonly onRun: (command: PermitCommand) => void;
}) {
  const { t } = useTranslation('hse');
  const [answers, setAnswers] = useState(EMPTY);
  const set =
    (field: 'words' | 'day' | 'time' | 'other') => (event: { target: { value: string } }) => {
      setAnswers((now) => ({ ...now, [field]: event.target.value }));
    };
  const open = permit.conflicts.filter((one) => !one.acknowledged);
  // The approver approves the period that was asked for, and no other.
  const asked = asking === 'renew' ? (permit.renewalRequest?.validTo ?? null) : null;
  const command = commandOf(asking, answers, asked);

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t(`permit.ask.${asking}`)}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('permit.close')}
          </Button>
          <Button
            variant={asking === 'suspend' ? 'danger' : 'primary'}
            disabled={command === null || isBusy}
            onClick={() => {
              if (command !== null) onRun(command);
            }}
          >
            {t(`permit.do.${asking}`)}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {asking === 'acknowledge' && (
          <Select
            label={t('permit.overlapsWith')}
            value={answers.other}
            placeholder={t('permit.choose')}
            options={open.map((one) => ({
              value: one.permitId,
              label: `${one.ref} · ${t(`permit.kind.${one.type}`)}`,
            }))}
            onChange={set('other')}
          />
        )}
        {WORDED.includes(asking) && (
          <TextArea
            label={t(`permit.words.${asking as 'suspend'}`)}
            value={answers.words}
            onChange={set('words')}
          />
        )}
        {asking === 'requestRenewal' && (
          <div className="grid grid-cols-2 gap-3">
            <TextField
              label={t('permit.day')}
              type="date"
              value={answers.day}
              onChange={set('day')}
            />
            <TextField
              label={t('permit.to')}
              type="time"
              value={answers.time}
              onChange={set('time')}
            />
          </div>
        )}
        {asked !== null && <AskedEnd at={asked} />}
        {CONFIRMED.includes(asking) && (
          <label className="flex min-h-11 items-start gap-2">
            <input
              type="checkbox"
              className="mt-1 size-5"
              checked={answers.isConfirmed}
              onChange={(event) => {
                const isConfirmed = event.target.checked;
                setAnswers((now) => ({ ...now, isConfirmed }));
              }}
            />
            <span>{t(`permit.confirm.${asking as 'submit'}`)}</span>
          </label>
        )}
      </div>
      <CommandError error={error} />
    </Dialog>
  );
}

function AskedEnd({ at }: { readonly at: string }) {
  const { t } = useTranslation('hse');
  const slotTime = useSlotTime();
  return <p className="font-medium">{t('permit.askedEnd', { time: slotTime(at) })}</p>;
}

/** The command the answers make, or `null` while something is missing. */
function commandOf(asking: Asking, answers: Answers, asked: string | null): PermitCommand | null {
  const words = answers.words.trim();
  if (WORDED.includes(asking) && words === '') return null;
  if (CONFIRMED.includes(asking) && !answers.isConfirmed) return null;
  switch (asking) {
    case 'submit':
      return { kind: 'submit', teamInducted: true };
    case 'acknowledge':
      return answers.other === ''
        ? null
        : { kind: 'acknowledge', conflictingPermitId: answers.other, reason: words };
    case 'suspend':
      return { kind: 'suspend', reason: words };
    case 'close':
      return { kind: 'close', handbackNote: words };
    case 'return':
      return { kind: 'decide', body: { outcome: 'revise_and_resubmit', comment: words } };
    case 'requestRenewal':
      return answers.day === '' || answers.time === ''
        ? null
        : { kind: 'requestRenewal', validTo: atSite(answers.day, answers.time) };
    case 'renew':
      return asked === null ? null : { kind: 'renew', validTo: asked };
  }
}
