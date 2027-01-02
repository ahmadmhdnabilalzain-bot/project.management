import {
  PROBLEM_CODES,
  SUBMITTAL_KINDS,
  type SubmittalDetail,
  type SubmittalKind,
} from '@pm/contracts';
import { useEffect, useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { Button, Dialog, Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { DISCIPLINE_CODES, DISCIPLINES } from '../document-control/disciplines';
import { CommandError } from './command-error';
import { DraftConflict } from './draft-conflict';
import {
  type DraftField,
  draftChanges,
  fieldsOf,
  newDraft,
  valuesOf,
  type DraftErrors,
} from './draft-form';
import { changesMeanwhile, merged } from './draft-merge';
import { useCreateSubmittal, useUpdateSubmittal } from './submittal-queries';
import { LocationPicker } from './location-picker';
import { SubcontractorPicker } from './subcontractor-picker';
import { WorkPackagePicker } from './work-package-picker';
import { useReloadWorkPackages } from './work-packages';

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
  const [isBlocked, setBlocked] = useState(false);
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
          <Button type="submit" form={form} isLoading={isSaving} disabled={isBlocked}>
            {t('submittals.save')}
          </Button>
        </>
      }
    >
      {/* Mounted only while open, so it starts from the record as it is then. */}
      <DraftForm {...props} id={form} onSaving={setSaving} onBlocked={setBlocked} />
    </Dialog>
  );
}

/** Uppercase for a code the contract wants in capitals. */
const CAPITALS = new Set(['countryOfOrigin']);
/** Where the contract allows something else than a title's length. */
const MAX_LENGTHS: Partial<Record<DraftField, number>> = {
  countryOfOrigin: 2,
  sampleDescription: 500,
};

function DraftForm({
  id,
  onSaving,
  onBlocked,
  projectId,
  submittal,
  onClose,
  onSaved,
}: DraftDialogProps & {
  readonly id: string;
  readonly onSaving: (isSaving: boolean) => void;
  readonly onBlocked: (isBlocked: boolean) => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const create = useCreateSubmittal(user, projectId);
  const update = useUpdateSubmittal(user, projectId);
  const [kind, setKind] = useState<SubmittalKind>(submittal?.kind ?? 'mas');
  const [values, setValues] = useState(() => valuesOf(submittal));
  const [errors, setErrors] = useState<DraftErrors>({});
  // The record as this form started from it. Only what the person changes against it is sent.
  const [base, setBase] = useState(submittal);
  // Starting again from the newer version remounts the work package lists.
  const [round, setRound] = useState(0);
  const failure = create.error ?? update.error;
  const reloadPackages = useReloadWorkPackages(user, projectId);

  const isStale =
    base !== undefined &&
    submittal !== undefined &&
    submittal.rowVersion !== base.rowVersion &&
    !update.isPending &&
    !update.isSuccess;
  // A save whose answer was lost looks like a colleague's change. If the record now says what the
  // form says, there is nothing to ask: it is saved.
  const serverHasIt =
    isStale &&
    update.isError &&
    fieldsOf(kind).every((field) => values[field].trim() === valuesOf(submittal)[field]);
  useEffect(() => {
    if (!serverHasIt) return;
    onClose();
    onSaved?.(submittal);
  }, [serverHasIt, onClose, onSaved, submittal]);
  useEffect(() => {
    onBlocked(isStale);
    return () => {
      onBlocked(false);
    };
  }, [isStale, onBlocked]);
  const startFrom = (next: SubmittalDetail, nextValues: typeof values) => {
    setBase(next);
    setValues(nextValues);
    setErrors({});
    setRound(round + 1);
    update.reset();
  };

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
    if (isStale) return;
    const checked = base ? draftChanges(base, values) : newDraft(kind, values);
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
    // The form sends one reference, the work package. Refused, it was archived meanwhile.
    const sentPackage = Boolean((checked.body as { wbsNodeId?: string | null }).wbsNodeId);
    const answered = {
      ...saved,
      onError: (error: Error) => {
        const isRefusedReference =
          error instanceof ApiError && error.code === PROBLEM_CODES.referenceInvalid;
        if (!sentPackage || !isRefusedReference) return;
        setValues((typed) => ({ ...typed, wbsNodeId: valuesOf(base).wbsNodeId }));
        setErrors({ wbsNodeId: 'packageGone' });
        reloadPackages();
      },
    };
    if (base) update.mutate({ submittal: base, body: checked.body }, answered);
    else create.mutate(checked.body as Parameters<typeof create.mutate>[0], answered);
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
      {failure && !isStale && <CommandError error={failure} />}
      {isStale && !serverHasIt && (
        <DraftConflict
          changes={changesMeanwhile(fieldsOf(kind), valuesOf(base), values, valuesOf(submittal))}
          canContinue={submittal.actions.includes('edit')}
          onContinue={(choices) => {
            const changes = changesMeanwhile(
              fieldsOf(kind),
              valuesOf(base),
              values,
              valuesOf(submittal),
            );
            startFrom(submittal, merged(values, changes, choices));
          }}
          onDiscard={() => {
            startFrom(submittal, valuesOf(submittal));
          }}
        />
      )}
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
        if (field === 'wbsNodeId' || field === 'activityNodeId') {
          return (
            <WorkPackagePicker
              key={`${field}-${String(round)}`}
              projectId={projectId}
              nodeType={field === 'wbsNodeId' ? 'package' : 'activity'}
              value={values[field]}
              current={field === 'wbsNodeId' ? (submittal?.workPackage ?? null) : null}
              error={message(field)}
              onChange={set}
            />
          );
        }
        if (field === 'locationNodeId') {
          return (
            <LocationPicker
              key={field}
              projectId={projectId}
              label={t('submittals.field.locationNodeId')}
              noneText={t('submittals.location.none')}
              value={values[field]}
              current={submittal?.location ?? null}
              error={message(field)}
              onChange={set}
            />
          );
        }
        if (field === 'subcontractorOrganisationId') {
          return (
            <SubcontractorPicker
              key={field}
              projectId={projectId}
              value={values[field]}
              currentName={submittal?.subcontractorOrganisationName ?? null}
              error={message(field)}
              onChange={set}
            />
          );
        }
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
            maxLength={MAX_LENGTHS[field] ?? 200}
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
