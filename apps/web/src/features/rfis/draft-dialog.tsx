import { RFI_ANSWER_DAYS, type CreateRfiRequest, type RfiDetail } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextArea, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { DISCIPLINE_CODES, DISCIPLINES } from '../document-control/disciplines';
import { CommandError } from '../submittals/command-error';
import { useRfiParties, useSaveRfi } from './queries';
import { languageOf } from './rfi-text';

type Text = 'subject' | 'question' | 'place' | 'drawingRef' | 'specSection';
type Values = Record<
  Text | 'disciplineCode' | 'addressed' | 'subcontractor' | 'answerDays' | 'blocked' | 'from',
  string
> & { critical: boolean };

const valuesOf = (rfi: RfiDetail | undefined): Values => ({
  subject: rfi?.subject ?? '',
  question: rfi?.question ?? '',
  place: rfi?.place ?? '',
  drawingRef: rfi?.drawingRef ?? '',
  specSection: rfi?.specSection ?? '',
  disciplineCode: rfi?.disciplineCode ?? '',
  addressed: rfi?.addressedOrganisationId ?? '',
  subcontractor: rfi?.subcontractorOrganisationId ?? '',
  answerDays: String(rfi?.answerDays ?? RFI_ANSWER_DAYS),
  critical: rfi?.criticalPath ?? false,
  blocked: rfi?.blockedDescription ?? '',
  from: rfi?.blockedFrom ?? '',
});

/** What the form cannot send, by field. */
function errorsOf(values: Values) {
  const days = Number(values.answerDays);
  const needed: (keyof Values)[] = [
    'subject',
    'question',
    'disciplineCode',
    'addressed',
    ...(values.critical ? (['blocked', 'from'] as const) : []),
  ];
  return {
    ...Object.fromEntries(
      needed.filter((field) => String(values[field]).trim() === '').map((f) => [f, 'required']),
    ),
    ...(Number.isInteger(days) && days >= 1 && days <= RFI_ANSWER_DAYS
      ? {}
      : { answerDays: 'days' }),
  } as Partial<Record<keyof Values, 'required' | 'days'>>;
}

const bodyOf = (values: Values): CreateRfiRequest => {
  const optional = (text: string) => (text.trim() === '' ? null : text.trim());
  return {
    subject: values.subject.trim(),
    question: values.question.trim(),
    lang: languageOf(values.question),
    disciplineCode: values.disciplineCode,
    addressedOrganisationId: values.addressed,
    subcontractorOrganisationId: values.subcontractor === '' ? null : values.subcontractor,
    place: optional(values.place),
    drawingRef: optional(values.drawingRef),
    specSection: optional(values.specSection),
    answerDays: Number(values.answerDays),
    criticalPath: values.critical,
    blockedDescription: values.critical ? optional(values.blocked) : null,
    blockedFrom: values.critical ? optional(values.from) : null,
  };
};

/** A new request, or a change to a draft. Mounted while open, so it starts from the record. */
export function DraftDialog({
  projectId,
  rfi,
  onClose,
  onSaved,
}: {
  readonly projectId: string;
  readonly rfi?: RfiDetail;
  readonly onClose: () => void;
  readonly onSaved?: (saved: RfiDetail) => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const form = useId();
  const criticalId = useId();
  const parties = useRfiParties(user, projectId);
  const save = useSaveRfi(user, projectId);
  // The version this form started from: a change made meanwhile is refused, not overwritten.
  const [base] = useState(rfi);
  const [values, setValues] = useState(() => valuesOf(rfi));
  const [errors, setErrors] = useState<ReturnType<typeof errorsOf>>({});
  const set = (field: keyof Values) => (event: { target: { value: string } }) => {
    setValues({ ...values, [field]: event.target.value });
  };
  const error = (field: keyof Values) => {
    const found = errors[field];
    return found === undefined ? undefined : t(`rfi.formError.${found}`);
  };
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const found = errorsOf(values);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const body = bodyOf(values);
    save.mutate(base ? { rfi: base, body } : { rfi: undefined, body }, {
      onSuccess: (saved) => {
        onClose();
        onSaved?.(saved);
      },
    });
  };

  const choices = (list: readonly { organisationId: string; name: string }[] | undefined) =>
    (list ?? []).map(({ organisationId, name }) => ({ value: organisationId, label: name }));
  const codes = DISCIPLINES.map((key) => ({
    value: (DISCIPLINE_CODES[key][2] ?? DISCIPLINE_CODES[key][0]).toUpperCase(),
    label: t(`discipline.${key}`),
  }));
  const code = values.disciplineCode;

  return (
    <Dialog
      isOpen
      title={t(rfi ? 'rfi.action.edit' : 'rfi.new')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('submittals.cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={save.isPending}>
            {t('submittals.save')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {save.error && <CommandError error={save.error} />}
        {parties.error && <CommandError error={parties.error} />}
        <TextField
          label={t('rfi.field.subject')}
          required
          dir="auto"
          maxLength={200}
          value={values.subject}
          error={error('subject')}
          onChange={set('subject')}
        />
        <TextArea
          label={t('rfi.field.question')}
          required
          hint={t('rfi.noMoney')}
          maxLength={4000}
          rows={5}
          value={values.question}
          error={error('question')}
          onChange={set('question')}
        />
        <Select
          label={t('rfi.field.addressed')}
          required
          placeholder={t('rfi.field.choose')}
          options={choices(parties.data?.addressees)}
          value={values.addressed}
          error={error('addressed')}
          onChange={set('addressed')}
        />
        <Select
          label={t('rfi.field.discipline')}
          required
          placeholder={t('rfi.field.choose')}
          options={[
            ...codes,
            ...(code !== '' && !codes.some((option) => option.value === code)
              ? [{ value: code, label: code }]
              : []),
          ]}
          value={code}
          error={error('disciplineCode')}
          onChange={set('disciplineCode')}
        />
        {(parties.data?.subcontractors.length ?? 0) > 0 && (
          <Select
            label={t('rfi.field.subcontractor')}
            options={[
              { value: '', label: t('rfi.field.none') },
              ...choices(parties.data?.subcontractors),
            ]}
            value={values.subcontractor}
            onChange={set('subcontractor')}
          />
        )}
        <TextField
          label={t('rfi.field.place')}
          dir="auto"
          maxLength={200}
          value={values.place}
          onChange={set('place')}
        />
        <TextField
          label={t('rfi.field.drawing')}
          dir="auto"
          maxLength={100}
          value={values.drawingRef}
          onChange={set('drawingRef')}
        />
        <TextField
          label={t('rfi.field.spec')}
          dir="auto"
          maxLength={60}
          value={values.specSection}
          onChange={set('specSection')}
        />
        <TextField
          label={t('rfi.field.answerDays')}
          inputMode="numeric"
          value={values.answerDays}
          error={error('answerDays')}
          onChange={set('answerDays')}
        />
        <label htmlFor={criticalId} className="flex min-h-11 items-center gap-2">
          <input
            id={criticalId}
            type="checkbox"
            className="size-5 accent-accent"
            checked={values.critical}
            onChange={(event) => {
              setValues({ ...values, critical: event.target.checked });
            }}
          />
          {t('rfi.field.critical')}
        </label>
        {values.critical && (
          <>
            <TextField
              label={t('rfi.field.blockedWhat')}
              required
              dir="auto"
              maxLength={500}
              value={values.blocked}
              error={error('blocked')}
              onChange={set('blocked')}
            />
            <TextField
              label={t('rfi.field.blockedFrom')}
              required
              type="date"
              value={values.from}
              error={error('from')}
              onChange={set('from')}
            />
          </>
        )}
      </form>
    </Dialog>
  );
}
