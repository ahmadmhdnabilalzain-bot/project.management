import { PROBLEM_CODES, type MeetingAction, type MeetingPageResponse } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Dialog, TextArea, TextField, type ButtonVariant } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { Checkbox } from './checkbox';
import { CommandError, isOvertaken } from './command-error';
import { useMeetingCommand, type MeetingCommandInput } from './meeting-queries';
import { siteClock, siteToday } from './site-time';

/** The actions that stand at the top of the page, and how much each stands out. */
const HEADER: readonly (readonly [Asked, ButtonVariant])[] = [
  ['issueAgenda', 'primary'],
  ['open', 'primary'],
  ['close', 'primary'],
  ['reschedule', 'secondary'],
  ['cancel', 'danger'],
];

/** The actions that ask before they act. */
type Asked = Exclude<MeetingAction, 'addAgendaItem' | 'recordAttendance'>;

interface Props {
  readonly projectId: string;
  readonly meeting: MeetingPageResponse;
}

/** What the server says the caller may do now. The screen offers these and guesses nothing. */
export function MeetingActions({ projectId, meeting }: Props) {
  return HEADER.filter(([action]) => meeting.actions.includes(action)).map(([action, variant]) => (
    <MeetingActionButton
      key={action}
      projectId={projectId}
      meeting={meeting}
      action={action}
      variant={variant}
    />
  ));
}

export function MeetingActionButton({
  projectId,
  meeting,
  action,
  variant,
}: Props & { readonly action: Asked; readonly variant: ButtonVariant }) {
  const { t } = useTranslation('meetings');
  // The meeting as it was when the person was asked: trying again sends the same version under
  // the same key, so a request whose answer was lost is replayed and never made twice.
  const [asking, setAsking] = useState<MeetingPageResponse>();
  return (
    <>
      <Button
        variant={variant}
        onClick={() => {
          setAsking(meeting);
        }}
      >
        {t(`action.${action}`)}
      </Button>
      {asking && (
        <ActionDialog
          projectId={projectId}
          meeting={asking}
          action={action}
          onClose={() => {
            setAsking(undefined);
          }}
        />
      )}
    </>
  );
}

function ActionDialog({
  projectId,
  meeting,
  action,
  onClose,
}: Props & { readonly action: Asked; readonly onClose: () => void }) {
  const { t } = useTranslation('meetings');
  const form = useId();
  const user = useSignedInUser();
  const command = useMeetingCommand(user, projectId);
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(meeting.date);
  const [time, setTime] = useState(siteClock(meeting.scheduledAt));
  const [keepDayOff, setKeepDayOff] = useState(false);
  const [isChecked, setChecked] = useState(false);
  const needsReason = action === 'cancel' || action === 'reschedule' || action === 'endSeries';
  // The server alone knows the holidays: it says when the chosen day needs a yes.
  const [askedDayOff, setAskedDayOff] = useState(false);
  const refusedFields =
    command.error instanceof ApiError && command.error.code === PROBLEM_CODES.validationFailed
      ? (command.error.problem?.errors ?? []).map(({ path }) => path)
      : [];
  if (refusedFields.includes('body.acknowledgeNonWorkingDay') && !askedDayOff) {
    setAskedDayOff(true);
  }
  const dateError =
    command.error instanceof ApiError && command.error.code === PROBLEM_CODES.conflict
      ? t('formError.dateTaken')
      : refusedFields.includes('body.date') || (isChecked && date < siteToday())
        ? t('formError.past')
        : undefined;
  const isFieldError = dateError !== undefined || askedDayOff;

  const input = (): MeetingCommandInput | undefined => {
    const why = reason.trim();
    switch (action) {
      case 'cancel':
      case 'endSeries':
        return why === '' ? undefined : { command: action, reason: why };
      case 'reschedule':
        if (why === '' || date < siteToday() || time === '') return undefined;
        return {
          command: action,
          body: { date, time, reason: why, acknowledgeNonWorkingDay: keepDayOff },
        };
      default:
        return { command: action };
    }
  };
  const send = (event: SyntheticEvent) => {
    event.preventDefault();
    setChecked(true);
    const checked = input();
    if (checked === undefined) return;
    command.mutate({ ...checked, meeting }, { onSuccess: onClose });
  };

  return (
    <Dialog
      isOpen
      title={t(`action.${action}`)}
      description={t(`confirm.${action}`)}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('dismiss')}
          </Button>
          <Button
            type="submit"
            form={form}
            variant={action === 'cancel' || action === 'endSeries' ? 'danger' : 'primary'}
            disabled={isOvertaken(command.error)}
            isLoading={command.isPending}
          >
            {t(`action.${action}`)}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={send} className="flex flex-col gap-3">
        {command.error && !isFieldError && <CommandError error={command.error} />}
        {action === 'reschedule' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField
              type="date"
              label={t('field.date')}
              value={date}
              min={siteToday()}
              error={dateError}
              onChange={(event) => {
                command.reset();
                setAskedDayOff(false);
                setKeepDayOff(false);
                setDate(event.target.value);
              }}
            />
            <TextField
              type="time"
              label={t('field.time')}
              hint={t('timeZone')}
              value={time}
              error={isChecked && time === '' ? t('formError.required') : undefined}
              onChange={(event) => {
                setTime(event.target.value);
              }}
            />
          </div>
        )}
        {askedDayOff && (
          <div className="rounded-control border border-divider px-3">
            <Checkbox
              label={t('field.acknowledge')}
              isChecked={keepDayOff}
              onChange={setKeepDayOff}
            />
          </div>
        )}
        {needsReason && (
          <TextArea
            label={t('field.reason')}
            value={reason}
            maxLength={500}
            required
            error={isChecked && reason.trim() === '' ? t('formError.required') : undefined}
            onChange={(event) => {
              setReason(event.target.value);
            }}
          />
        )}
      </form>
    </Dialog>
  );
}
