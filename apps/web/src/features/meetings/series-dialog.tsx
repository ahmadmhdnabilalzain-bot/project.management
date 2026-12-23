import { MEETING_SERIES_TYPES, PROBLEM_CODES, type MeetingChoicesResponse } from '@pm/contracts';
import { useEffect, useId, useRef, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Dialog, ErrorState, Select, Skeleton, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from './command-error';
import { InviteePicker } from './invitee-picker';
import { useCreateSeries, useMeetingChoices } from './meeting-queries';
import {
  DURATIONS,
  EMPTY_SERIES,
  newSeries,
  REPEATS,
  type Repeats,
  type SeriesErrors,
  type SeriesValues,
} from './series-form';

interface SeriesDialogProps {
  readonly projectId: string;
  readonly isOpen: boolean;
  readonly onClose: () => void;
  /** The first meeting of the new series. */
  readonly onCreated: (meetingId: string) => void;
}

export function SeriesDialog(props: SeriesDialogProps) {
  const { t } = useTranslation('meetings');
  const form = useId();
  const [isSaving, setSaving] = useState(false);
  return (
    <Dialog
      isOpen={props.isOpen}
      title={t('newSeries')}
      onClose={props.onClose}
      footer={
        <>
          <Button variant="secondary" onClick={props.onClose}>
            {t('dismiss')}
          </Button>
          <Button type="submit" form={form} isLoading={isSaving}>
            {t('create')}
          </Button>
        </>
      }
    >
      {/* Mounted only while open, so it starts empty and asks for the companies afresh. */}
      <SeriesLoader {...props} id={form} onSaving={setSaving} />
    </Dialog>
  );
}

type FormProps = SeriesDialogProps & {
  readonly id: string;
  readonly onSaving: (isSaving: boolean) => void;
};

function SeriesLoader(props: FormProps) {
  const { t } = useTranslation('meetings');
  const user = useSignedInUser();
  const choices = useMeetingChoices(user, props.projectId);
  if (choices.data) return <SeriesForm {...props} choices={choices.data} />;
  if (choices.error) {
    return (
      <ErrorState
        title={t('choicesError')}
        error={choices.error}
        headingLevel={3}
        onRetry={() => void choices.refetch()}
      />
    );
  }
  return <Skeleton />;
}

function SeriesForm({
  id,
  projectId,
  choices,
  onSaving,
  onClose,
  onCreated,
}: FormProps & { readonly choices: MeetingChoicesResponse }) {
  const { t } = useTranslation('meetings');
  const user = useSignedInUser();
  const create = useCreateSeries(user, projectId);
  const [values, setValues] = useState<SeriesValues>(EMPTY_SERIES);
  const [errors, setErrors] = useState<SeriesErrors>({});
  const form = useRef<HTMLFormElement>(null);
  // To the first thing that is wrong, so that a keyboard or screen reader lands on it.
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);
  const set = (changes: Partial<SeriesValues>) => {
    setValues({ ...values, ...changes });
  };
  const codeTaken =
    create.error instanceof ApiError && create.error.code === PROBLEM_CODES.conflict;
  const message = (field: keyof SeriesErrors) => {
    const error = field === 'code' && codeTaken ? 'codeTaken' : errors[field];
    return error ? t(`formError.${error}`) : undefined;
  };

  const save = (event: SyntheticEvent) => {
    event.preventDefault();
    const own = choices.companies.find((company) => company.isOwn)?.organisationId ?? '';
    const checked = newSeries(values, choices.today, own);
    if ('errors' in checked) {
      setErrors(checked.errors);
      return;
    }
    setErrors({});
    onSaving(true);
    create.mutate(checked.body, {
      onSuccess: (meeting) => {
        onClose();
        onCreated(meeting.id);
      },
      onSettled: () => {
        onSaving(false);
      },
    });
  };

  return (
    <form id={id} ref={form} noValidate onSubmit={save} className="flex flex-col gap-3">
      {create.error && !codeTaken && <CommandError error={create.error} />}
      <TextField
        label={t('field.titleEn')}
        value={values.titleEn}
        error={message('titleEn')}
        dir="ltr"
        lang="en"
        maxLength={200}
        onChange={(event) => {
          set({ titleEn: event.target.value });
        }}
      />
      <TextField
        label={t('field.titleAr')}
        value={values.titleAr}
        dir="rtl"
        lang="ar"
        maxLength={200}
        onChange={(event) => {
          set({ titleAr: event.target.value });
        }}
      />
      <Select
        label={t('field.type')}
        value={values.type}
        options={MEETING_SERIES_TYPES.map((value) => ({ value, label: t(`type.${value}`) }))}
        onChange={(event) => {
          set({ type: event.target.value as SeriesValues['type'] });
        }}
      />
      <TextField
        label={t('field.code')}
        hint={t('field.codeHint')}
        value={values.code}
        error={message('code')}
        dir="ltr"
        maxLength={7}
        onChange={(event) => {
          create.reset();
          set({ code: event.target.value.toUpperCase() });
        }}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          type="date"
          label={t('field.firstDate')}
          value={values.firstDate}
          min={choices.today}
          error={message('firstDate')}
          onChange={(event) => {
            set({ firstDate: event.target.value });
          }}
        />
        <TextField
          type="time"
          label={t('field.time')}
          hint={t('timeZone')}
          value={values.time}
          error={message('time')}
          onChange={(event) => {
            set({ time: event.target.value });
          }}
        />
        <Select
          label={t('field.repeats')}
          value={values.repeats}
          options={(Object.keys(REPEATS) as Repeats[]).map((value) => ({
            value,
            label: t(`repeats.${value}`),
          }))}
          onChange={(event) => {
            set({ repeats: event.target.value as Repeats });
          }}
        />
        <Select
          label={t('field.duration')}
          value={String(values.durationMin)}
          options={DURATIONS.map((value) => ({
            value: String(value),
            label: t('agenda.duration', { count: value }),
          }))}
          onChange={(event) => {
            set({ durationMin: Number(event.target.value) });
          }}
        />
      </div>
      <TextField
        label={t('field.venue')}
        value={values.venueText}
        maxLength={500}
        onChange={(event) => {
          set({ venueText: event.target.value });
        }}
      />
      <TextField
        type="url"
        label={t('field.link')}
        value={values.onlineLink}
        error={message('onlineLink')}
        dir="ltr"
        maxLength={500}
        onChange={(event) => {
          set({ onlineLink: event.target.value });
        }}
      />
      <InviteePicker
        choices={choices}
        companies={values.companies}
        people={values.people}
        error={message('invitees')}
        onChange={set}
      />
    </form>
  );
}
