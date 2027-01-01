import { sampleLogEntryRequestSchema } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from '../submittals/command-error';
import { errorOf, type SampleError } from './sample-form';
import { useAddLogEntry } from './sample-queries';

const FIELDS = ['description', 'location', 'receivedOn'] as const;

/** Records where the physical sample was handed in. */
export function LogDialog({
  projectId,
  submittalId,
  onClose,
}: {
  readonly projectId: string;
  readonly submittalId: string;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const form = useId();
  const add = useAddLogEntry(user, projectId, submittalId);
  const [values, setValues] = useState({ description: '', location: '', receivedOn: '' });
  const [errors, setErrors] = useState<Partial<Record<(typeof FIELDS)[number], SampleError>>>({});

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const checked = sampleLogEntryRequestSchema.safeParse(values);
    if (!checked.success) {
      const found: typeof errors = {};
      for (const issue of checked.error.issues) {
        const field = issue.path[0] as (typeof FIELDS)[number];
        found[field] ??= errorOf(issue, values[field]);
      }
      setErrors(found);
      return;
    }
    setErrors({});
    add.mutate(checked.data, { onSuccess: onClose });
  };

  return (
    <Dialog
      isOpen
      title={t('sample.log.add')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('submittals.cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={add.isPending}>
            {t('submittals.save')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {add.error && <CommandError error={add.error} />}
        {FIELDS.map((field) => (
          <TextField
            key={field}
            label={t(`sample.log.${field}`)}
            type={field === 'receivedOn' ? 'date' : 'text'}
            dir="auto"
            required
            value={values[field]}
            error={errors[field] && t(`sample.formError.${errors[field]}`)}
            onChange={(event) => {
              setValues({ ...values, [field]: event.target.value });
            }}
          />
        ))}
      </form>
    </Dialog>
  );
}
