import { ACTIVITY_KINDS, LINK_TYPES, type Programme, type ProgrammeActivity } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import {
  badLagsOf,
  changeOf,
  errorsOf,
  predecessorsOf,
  valuesOf,
  type Predecessor,
  type Values,
} from './activity-form';
import { ActivityPicker } from './activity-picker';
import { ConstraintFields } from './constraint-fields';
import { useName } from './names';
import { useChangeProgramme, useProgrammeNodes } from './queries';
import { useWeeklyPlan } from './weekly-plan-queries';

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
  const [base] = useState(() => ({ version: programme.rowVersion, programme }));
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
  const badLags = badLagsOf(predecessors);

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
    if (Object.keys(errors).length > 0 || badLags.size > 0) return;
    send(changeOf(base.programme, id, values, predecessors));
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
        <CompanyField projectId={programme.projectId} {...field('responsibleOrgId')} />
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
          badLags={isChecked ? badLags : undefined}
          onChange={setPredecessors}
        />
        <ConstraintFields values={values} field={field} />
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

/**
 * Who does the work, from the companies the weekly plan commits. Somebody who may not read that
 * list sees no field, and the company the record names goes back unchanged.
 */
function CompanyField({
  projectId,
  value,
  onChange,
}: {
  readonly projectId: string;
  readonly value: string;
  readonly onChange: (event: { target: { value: string } }) => void;
}) {
  const { t } = useTranslation('programme');
  const user = useSignedInUser();
  const name = useName();
  const plan = useWeeklyPlan(user, projectId, undefined);
  if (plan.error) {
    return (
      <p className="text-sm text-text-muted" role="status">
        {t('activity.companiesUnavailable')}
      </p>
    );
  }
  const companies = plan.data?.contractors ?? [];
  // Not in the list, or the list is not here yet: the value keeps an option of its own.
  const isUnlisted = value !== '' && !companies.some((company) => company.orgId === value);
  const unlisted = plan.isPending ? 'activity.companyLoading' : 'activity.otherCompany';
  return (
    <Select
      label={t('field.responsible')}
      options={[
        { value: '', label: t('activity.noCompany') },
        ...companies.map((company) => ({ value: company.orgId, label: name(company) })),
        ...(isUnlisted ? [{ value, label: t(unlisted) }] : []),
      ]}
      value={value}
      onChange={onChange}
    />
  );
}

function PredecessorFields({
  programme,
  activityId,
  entries,
  badLags,
  onChange,
}: {
  readonly programme: Programme;
  readonly activityId: string;
  readonly entries: readonly Predecessor[];
  readonly badLags: ReadonlySet<number> | undefined;
  readonly onChange: (entries: Predecessor[]) => void;
}) {
  const { t } = useTranslation('programme');
  const others = programme.activities.filter((a) => a.id !== activityId);
  const change = (index: number, part: Partial<Predecessor>) => {
    onChange(entries.map((entry, at) => (at === index ? { ...entry, ...part } : entry)));
  };
  return (
    <fieldset className="sm:col-span-2">
      <legend className="mb-2 font-medium">{t('activity.predecessors')}</legend>
      {entries.map((entry, index) => (
        // The rows have no identity of their own; they are only added at the end and removed.
        <div key={index} className="mb-3 flex flex-wrap items-end gap-3">
          <ActivityPicker
            label={t('activity.predecessor', { number: index + 1 })}
            activities={others}
            value={entry.predecessorId}
            onChange={(predecessorId) => {
              change(index, { predecessorId });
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
            error={badLags?.has(index) ? t('invalid.number') : undefined}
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
