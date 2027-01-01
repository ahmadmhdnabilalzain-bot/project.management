import { ACTIVITY_KINDS, LINK_TYPES, type Programme, type ProgrammeActivity } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import {
  changeOf,
  CONSTRAINTS,
  errorsOf,
  predecessorsOf,
  valuesOf,
  type Predecessor,
  type Values,
} from './activity-form';
import { useName } from './names';
import { useChangeProgramme, useProgrammeNodes } from './queries';

/** A new activity, or a change to one. Mounted while open, so it starts from the record. */
export function ActivityDialog({
  programme,
  activity,
  onClose,
}: {
  readonly programme: Programme;
  readonly activity: ProgrammeActivity | undefined;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('programme');
  const user = useSignedInUser();
  const form = useId();
  const name = useName();
  const nodes = useProgrammeNodes(user, programme.projectId);
  const save = useChangeProgramme(user, programme.projectId);
  // The version and record this form started from: a change made meanwhile is refused.
  const [base] = useState(() => ({ version: programme.rowVersion, programme, activity }));
  const [id] = useState(() => activity?.id ?? crypto.randomUUID());
  const [values, setValues] = useState<Values>(() =>
    valuesOf(activity, { wbsNodeId: '', calendarId: programme.calendars[0]?.id ?? '' }),
  );
  const [predecessors, setPredecessors] = useState<Predecessor[]>(() =>
    predecessorsOf(programme, activity?.id),
  );
  const [isChecked, setChecked] = useState(false);
  const [isRemoving, setRemoving] = useState(false);
  const errors = errorsOf(values);

  const field = (key: keyof Values) => ({
    value: values[key],
    onChange: (event: { target: { value: string } }) => {
      setValues((before) => ({ ...before, [key]: event.target.value }));
    },
    error: isChecked && errors[key] !== undefined ? t(`invalid.${errors[key]}`) : undefined,
  });

  const send = (change: Parameters<typeof save.mutate>[0]['change']) => {
    save.mutate({ version: base.version, change }, { onSuccess: onClose });
  };
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setChecked(true);
    if (Object.keys(errors).length > 0) return;
    send(changeOf(base.programme, base.activity, id, values, predecessors));
  };

  return (
    <Dialog
      isOpen
      size="wide"
      onClose={onClose}
      title={activity === undefined ? t('activity.new') : t('activity.edit')}
      footer={
        <>
          {activity !== undefined && (
            <Button
              variant="secondary"
              className="me-auto"
              isLoading={save.isPending && isRemoving}
              onClick={() => {
                if (!isRemoving) {
                  setRemoving(true);
                  return;
                }
                send({ removeActivityIds: [activity.id] });
              }}
            >
              {t(isRemoving ? 'activity.confirmRemove' : 'activity.remove')}
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={save.isPending && !isRemoving}>
            {t('save')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
        {save.error && (
          <ErrorState
            title={t('saveFailed')}
            description={t('saveFailedBody')}
            error={save.error}
            headingLevel={3}
            className="sm:col-span-2"
          />
        )}
        <TextField label={t('field.code')} required data-autofocus {...field('code')} />
        <Select
          label={t('field.kind')}
          options={ACTIVITY_KINDS.map((kind) => ({ value: kind, label: t(`kind.${kind}`) }))}
          {...field('kind')}
        />
        <TextField label={t('field.nameEn')} required dir="ltr" {...field('nameEn')} />
        <TextField label={t('field.nameAr')} dir="rtl" {...field('nameAr')} />
        <Select
          label={t('field.wbs')}
          required
          placeholder={t('field.wbsChoose')}
          options={(nodes.data ?? []).map((node) => ({
            value: node.id,
            label: `${node.code} ${name(node)}`,
          }))}
          {...field('wbsNodeId')}
        />
        <Select
          label={t('field.calendar')}
          options={programme.calendars.map((c) => ({ value: c.id, label: c.name }))}
          {...field('calendarId')}
        />
        {values.kind === 'task' && (
          <TextField
            label={t('field.durationDays')}
            inputMode="numeric"
            {...field('durationDays')}
          />
        )}
        <PredecessorFields
          programme={programme}
          activityId={id}
          entries={predecessors}
          onChange={setPredecessors}
        />
        <details className="sm:col-span-2">
          <summary className="min-h-11 cursor-pointer py-2 font-medium">
            {t('activity.constraints')}
          </summary>
          <div className="grid gap-4 sm:grid-cols-2">
            {CONSTRAINTS.map((key) => (
              <TextField key={key} type="date" label={t(`field.${key}`)} {...field(key)} />
            ))}
          </div>
        </details>
        <details className="sm:col-span-2" open={activity?.actualStart != null}>
          <summary className="min-h-11 cursor-pointer py-2 font-medium">
            {t('activity.progress')}
          </summary>
          <div className="grid gap-4 sm:grid-cols-3">
            <TextField type="date" label={t('field.actualStart')} {...field('actualStart')} />
            <TextField type="date" label={t('field.actualFinish')} {...field('actualFinish')} />
            <TextField
              label={t('field.remainingDays')}
              inputMode="numeric"
              {...field('remainingDays')}
            />
          </div>
        </details>
      </form>
    </Dialog>
  );
}

function PredecessorFields({
  programme,
  activityId,
  entries,
  onChange,
}: {
  readonly programme: Programme;
  readonly activityId: string;
  readonly entries: readonly Predecessor[];
  readonly onChange: (entries: Predecessor[]) => void;
}) {
  const { t } = useTranslation('programme');
  const name = useName();
  const options = programme.activities
    .filter((a) => a.id !== activityId)
    .map((a) => ({ value: a.id, label: `${a.code} ${name(a)}` }));
  const change = (index: number, part: Partial<Predecessor>) => {
    onChange(entries.map((entry, at) => (at === index ? { ...entry, ...part } : entry)));
  };
  return (
    <fieldset className="sm:col-span-2">
      <legend className="mb-2 font-medium">{t('activity.predecessors')}</legend>
      {entries.map((entry, index) => (
        // The rows have no identity of their own; they are only added at the end and removed.
        <div key={index} className="mb-3 flex flex-wrap items-end gap-3">
          <Select
            label={t('activity.predecessor', { number: index + 1 })}
            className="min-w-48 flex-1"
            placeholder={t('activity.choose')}
            options={options}
            value={entry.predecessorId}
            onChange={(event) => {
              change(index, { predecessorId: event.target.value });
            }}
          />
          <Select
            label={t('activity.linkType')}
            options={LINK_TYPES.map((type) => ({ value: type, label: t(`link.${type}`) }))}
            value={entry.type}
            onChange={(event) => {
              const type = LINK_TYPES.find((one) => one === event.target.value);
              if (type !== undefined) change(index, { type });
            }}
          />
          <TextField
            label={t('activity.lag')}
            className="w-24"
            inputMode="numeric"
            value={entry.lagDays}
            onChange={(event) => {
              change(index, { lagDays: event.target.value });
            }}
          />
          <Button
            variant="secondary"
            onClick={() => {
              onChange(entries.filter((_, at) => at !== index));
            }}
          >
            {t('activity.removeLink', { number: index + 1 })}
          </Button>
        </div>
      ))}
      <Button
        variant="secondary"
        size="sm"
        onClick={() => {
          onChange([...entries, { predecessorId: '', type: 'FS', lagDays: '0' }]);
        }}
      >
        {t('activity.addPredecessor')}
      </Button>
    </fieldset>
  );
}
