import { SUBMITTAL_KINDS, type SubmittalDetail, type SubmittalKind } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { DISCIPLINE_CODES, DISCIPLINES } from '../document-control/disciplines';
import { CommandError } from './command-error';
import { draftChanges, fieldsOf, newDraft, valuesOf, type DraftErrors } from './draft-form';
import { useCreateSubmittal, useUpdateSubmittal } from './submittal-queries';

interface DraftDialogProps {
  readonly projectId: string;
  /** The draft being changed; without one, a new submittal. */
  readonly submittal?: SubmittalDetail;
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly onSaved?: (saved: SubmittalDetail) => void;
}

export function DraftDialog(props: DraftDialogProps) {
  const { t } = useTranslation('document-control');
  const form = useId();
  const [isSaving, setSaving] = useState(false);
  return (
    <Dialog
      isOpen={props.isOpen}
      title={t(props.submittal ? 'submittals.action.edit' : 'submittals.new')}
      onClose={props.onClose}
      footer={
        <>
          <Button variant="secondary" onClick={props.onClose}>
            {t('submittals.cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={isSaving}>
            {t('submittals.save')}
          </Button>
        </>
      }
    >
      {/* Mounted only while open, so it starts from the record as it is then. */}
      <DraftForm {...props} id={form} onSaving={setSaving} />
    </Dialog>
  );
}

/** Uppercase for a code the contract wants in capitals. */
const CAPITALS = new Set(['countryOfOrigin']);

function DraftForm({
  id,
  onSaving,
  projectId,
  submittal,
  onClose,
  onSaved,
}: DraftDialogProps & { readonly id: string; readonly onSaving: (isSaving: boolean) => void }) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const create = useCreateSubmittal(user, projectId);
  const update = useUpdateSubmittal(user, projectId);
  const [kind, setKind] = useState<SubmittalKind>(submittal?.kind ?? 'mas');
  const [values, setValues] = useState(() => valuesOf(submittal));
  const [errors, setErrors] = useState<DraftErrors>({});
  const failure = create.error ?? update.error;

  const saved = {
    onSuccess: (answer: SubmittalDetail) => {
      onClose();
      onSaved?.(answer);
    },
    onSettled: () => {
      onSaving(false);
    },
  };

  const save = (event: SyntheticEvent) => {
    event.preventDefault();
    const checked = submittal ? draftChanges(submittal, values) : newDraft(kind, values);
    if (checked === undefined) {
      onClose();
      return;
    }
    if ('errors' in checked) {
      setErrors(checked.errors);
      return;
    }
    setErrors({});
    onSaving(true);
    if (submittal) update.mutate({ submittal, body: checked.body }, saved);
    else create.mutate(checked.body as Parameters<typeof create.mutate>[0], saved);
  };

  const message = (field: keyof DraftErrors) => {
    const error = errors[field];
    return error ? t(`submittals.formError.${error}`) : undefined;
  };
  // The codes a project numbers with; a code from elsewhere stays selected.
  const codes = DISCIPLINES.map((key) => ({
    value: (DISCIPLINE_CODES[key][1] ?? DISCIPLINE_CODES[key][0]).toUpperCase(),
    label: t(`discipline.${key}`),
  }));
  const code = values.disciplineCode;

  return (
    <form id={id} noValidate onSubmit={save} className="flex flex-col gap-3">
      {failure && <CommandError error={failure} />}
      {!submittal && (
        <Select
          label={t('submittals.field.kind')}
          value={kind}
          options={SUBMITTAL_KINDS.map((value) => ({
            value,
            label: t(`submittals.kind.${value}`),
          }))}
          onChange={(event) => {
            setKind(event.target.value as SubmittalKind);
          }}
        />
      )}
      {fieldsOf(kind).map((field) => {
        const set = (value: string) => {
          setValues({ ...values, [field]: CAPITALS.has(field) ? value.toUpperCase() : value });
        };
        if (field === 'disciplineCode') {
          return (
            <Select
              key={field}
              label={t(`submittals.field.${field}`)}
              value={code}
              error={message(field)}
              placeholder={t('submittals.noDiscipline')}
              options={[
                ...codes,
                ...(code !== '' && !codes.some((option) => option.value === code)
                  ? [{ value: code, label: code }]
                  : []),
              ]}
              onChange={(event) => {
                set(event.target.value);
              }}
            />
          );
        }
        return (
          <TextField
            key={field}
            label={t(`submittals.field.${field}`)}
            value={values[field]}
            error={message(field)}
            maxLength={field === 'countryOfOrigin' ? 2 : 200}
            {...(field === 'titleAr' ? { dir: 'rtl', lang: 'ar' } : {})}
            {...(field === 'countryOfOrigin' ? { hint: t('submittals.countryHint') } : {})}
            onChange={(event) => {
              set(event.target.value);
            }}
          />
        );
      })}
    </form>
  );
}
