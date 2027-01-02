import { systemCodeSchema } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from '../submittals/command-error';
import { HeaderFields, type HeaderValues } from './header-fields';
import { saveOf, type FieldErrors } from './model';
import { useSaveDraft } from './queries';

const BLANK: HeaderValues = { nameEn: '', nameAr: '', disciplineCode: '', specSectionId: '' };
const NO_LINES = { orEqual: false, clauses: [], makers: [], certificates: [] };

/** Starts the draft of a system: its code and heading. The lines are written in the editor. */
export function NewSystemDialog({
  projectId,
  taken,
  onClose,
  onCreated,
}: {
  readonly projectId: string;
  /** Codes that already have a draft here or an issued revision. */
  readonly taken: readonly string[];
  readonly onClose: () => void;
  readonly onCreated: (systemCode: string) => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const form = useId();
  const save = useSaveDraft(user, projectId);
  const [code, setCode] = useState('');
  const [values, setValues] = useState(BLANK);
  const [errors, setErrors] = useState<FieldErrors>(new Map());
  const [codeError, setCodeError] = useState<'invalid' | 'codeTaken'>();

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const parsed = systemCodeSchema.safeParse(code);
    const result = saveOf({ ...values, ...NO_LINES });
    const wrongCode = !parsed.success
      ? 'invalid'
      : taken.includes(parsed.data)
        ? 'codeTaken'
        : undefined;
    setCodeError(wrongCode);
    setErrors(result.ok ? new Map() : result.errors);
    if (!result.ok || !parsed.success || wrongCode !== undefined) return;
    save.mutate(
      { systemCode: parsed.data, body: result.save },
      {
        onSuccess: (draft) => {
          onClose();
          onCreated(draft.systemCode);
        },
      },
    );
  };

  return (
    <Dialog
      isOpen
      title={t('requirements.new')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('submittals.cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={save.isPending}>
            {t('requirements.create')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {save.error && <CommandError error={save.error} />}
        <TextField
          label={t('requirements.field.code')}
          required
          dir="ltr"
          maxLength={32}
          hint={t('requirements.field.codeHint')}
          value={code}
          error={codeError === undefined ? undefined : t(`requirements.error.${codeError}`)}
          onChange={(event) => {
            setCode(event.target.value);
          }}
        />
        <HeaderFields
          projectId={projectId}
          values={values}
          errors={errors}
          onChange={(changes) => {
            setValues({ ...values, ...changes });
          }}
        />
      </form>
    </Dialog>
  );
}
