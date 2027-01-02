import type { CorrespondenceDetail, CorrespondenceParties } from '@pm/contracts';
import { isInstruction } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextArea, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { DISCIPLINE_CODES, DISCIPLINES } from '../document-control/disciplines';
import { CommandError } from '../submittals/command-error';
import { CheckBox } from './check-box';
import { changeOf, createOf, errorsOf, valuesOf, type Errors, type Values } from './draft-values';
import { useCorrespondenceParties, useSaveCorrespondence } from './queries';

type Text = 'subject' | 'body' | 'yourReference' | 'replyBy' | 'noticeClause';

/** A new record, an answer, or a change to a draft. Mounted while open. */
export function DraftDialog({
  projectId,
  record,
  answers,
  onClose,
  onSaved,
}: {
  readonly projectId: string;
  readonly record?: CorrespondenceDetail;
  /** The record this one is written in answer to. */
  readonly answers?: CorrespondenceDetail;
  readonly onClose: () => void;
  readonly onSaved?: (saved: CorrespondenceDetail) => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const form = useId();
  const parties = useCorrespondenceParties(user, projectId);
  const save = useSaveCorrespondence(user, projectId);
  // The version this form started from: a change made meanwhile is refused, not overwritten.
  const [base] = useState(record);
  const [values, setValues] = useState(() => valuesOf(record, answers));
  const [errors, setErrors] = useState<Errors>({});
  const set = (change: Partial<Values>) => {
    setValues({ ...values, ...change });
  };
  const text = (field: Text) => ({
    value: values[field],
    onChange: (event: { target: { value: string } }) => {
      set({ [field]: event.target.value });
    },
  });
  const error = (field: keyof Values) =>
    errors[field] === undefined ? undefined : t('correspondence.formError.required');
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const found = errorsOf(values);
    setErrors(found);
    if (Object.keys(found).length > 0 || values.kind === '') return;
    save.mutate(
      base
        ? { record: base, body: changeOf(values) }
        : { record: undefined, body: createOf(values, values.kind) },
      {
        onSuccess: (saved) => {
          onClose();
          onSaved?.(saved);
        },
      },
    );
  };

  return (
    <Dialog
      isOpen
      title={t(
        base
          ? 'correspondence.action.edit'
          : answers
            ? 'correspondence.action.reply'
            : 'correspondence.new',
      )}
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
        <Addressing
          parties={parties.data}
          values={values}
          isNew={base === undefined}
          error={error}
          onChange={set}
        />
        <TextField
          label={t('correspondence.field.subject')}
          required
          dir="auto"
          maxLength={200}
          error={error('subject')}
          {...text('subject')}
        />
        <TextArea
          label={t('correspondence.field.body')}
          required
          hint={t('correspondence.noMoney')}
          rows={7}
          maxLength={10000}
          error={error('body')}
          {...text('body')}
        />
        <TextField
          label={t('correspondence.field.yourReference')}
          dir="auto"
          maxLength={200}
          {...text('yourReference')}
        />
        <TextField label={t('correspondence.field.replyBy')} type="date" {...text('replyBy')} />
        <CheckBox
          label={t('correspondence.field.notice')}
          checked={values.isNotice}
          onChange={(isNotice) => {
            set({ isNotice });
          }}
        />
        {values.isNotice && (
          <TextField
            label={t('correspondence.field.noticeClause')}
            dir="auto"
            maxLength={100}
            {...text('noticeClause')}
          />
        )}
      </form>
    </Dialog>
  );
}

/** What kind it is, to whom, for which trade, and who else gets a copy. */
function Addressing({
  parties,
  values,
  isNew,
  error,
  onChange,
}: {
  readonly parties: CorrespondenceParties | undefined;
  readonly values: Values;
  readonly isNew: boolean;
  readonly error: (field: keyof Values) => string | undefined;
  readonly onChange: (change: Partial<Values>) => void;
}) {
  const { t } = useTranslation('document-control');
  const instructs = values.kind !== '' && isInstruction(values.kind);
  const companies = parties?.companies ?? [];
  const recipients = companies.filter((company) => !instructs || company.mayBeInstructed);
  const codes = DISCIPLINES.map((key) => ({
    value: (DISCIPLINE_CODES[key][2] ?? DISCIPLINE_CODES[key][0]).toUpperCase(),
    label: t(`discipline.${key}`),
  }));
  const code = values.disciplineCode;
  const copies = companies.filter((company) => company.organisationId !== values.to);

  return (
    <>
      {isNew && (
        <Select
          label={t('correspondence.field.kind')}
          required
          placeholder={t('correspondence.field.choose')}
          options={(parties?.kinds ?? []).map((kind) => ({
            value: kind,
            label: t(`correspondence.kind.${kind}`),
          }))}
          value={values.kind}
          error={error('kind')}
          onChange={(event) => {
            onChange({ kind: event.target.value as Values['kind'] });
          }}
        />
      )}
      <Select
        label={t('correspondence.field.to')}
        required
        placeholder={t('correspondence.field.choose')}
        options={recipients.map((company) => ({
          value: company.organisationId,
          label: company.name,
        }))}
        value={values.to}
        error={error('to')}
        onChange={(event) => {
          onChange({ to: event.target.value });
        }}
      />
      <Select
        label={t('correspondence.field.discipline')}
        required={instructs}
        placeholder={t('correspondence.field.choose')}
        options={[
          ...codes,
          ...(code !== '' && !codes.some((option) => option.value === code)
            ? [{ value: code, label: code }]
            : []),
        ]}
        value={code}
        error={error('disciplineCode')}
        onChange={(event) => {
          onChange({ disciplineCode: event.target.value });
        }}
      />
      {copies.length > 0 && (
        <fieldset>
          <legend className="text-sm font-medium">{t('correspondence.field.copyTo')}</legend>
          {copies.map((company) => (
            <CheckBox
              key={company.organisationId}
              label={company.name}
              checked={values.copyTo.includes(company.organisationId)}
              onChange={(isChosen) => {
                onChange({
                  copyTo: isChosen
                    ? [...values.copyTo, company.organisationId]
                    : values.copyTo.filter((id) => id !== company.organisationId),
                });
              }}
            />
          ))}
        </fieldset>
      )}
    </>
  );
}
