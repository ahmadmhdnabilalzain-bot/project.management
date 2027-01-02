import type { MaterialSample } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Skeleton } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from '../submittals/command-error';
import { SampleFields } from './sample-fields';
import { checkSample, valuesOf, type SampleErrors } from './sample-form';
import { useSampleChoices, useSaveSample } from './sample-queries';

interface SampleDialogProps {
  readonly projectId: string;
  readonly submittalId: string;
  /** The version of the submittal the form starts from. */
  readonly rowVersion: number;
  readonly saved: MaterialSample | null;
  readonly onClose: () => void;
}

/** Mounted only while open, so it starts from the sample as it is then. */
export function SampleDialog({
  projectId,
  submittalId,
  rowVersion,
  saved,
  onClose,
}: SampleDialogProps) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const form = useId();
  const choices = useSampleChoices(user, projectId);
  const save = useSaveSample(user, projectId, submittalId);
  // The version the values were read at, so a change made meanwhile is refused, never written over.
  // A sample that does not exist yet starts from the record on the page.
  const [base] = useState(saved?.rowVersion ?? rowVersion);
  const [values, setValues] = useState(() => valuesOf(saved?.sample));
  const [errors, setErrors] = useState<SampleErrors>({});

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const checked = checkSample(values);
    if ('errors' in checked) {
      setErrors(checked.errors);
      return;
    }
    setErrors({});
    save.mutate({ body: checked.body, rowVersion: base }, { onSuccess: onClose });
  };

  return (
    <Dialog
      isOpen
      title={t(saved ? 'sample.edit' : 'sample.add')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('submittals.cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={save.isPending} disabled={!choices.data}>
            {t('submittals.save')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {save.error && <CommandError error={save.error} />}
        {choices.data ? (
          <SampleFields
            values={values}
            errors={errors}
            choices={choices.data}
            savedPlaces={saved?.names.usageLocations ?? []}
            onChange={(change) => {
              setValues((typed) => ({ ...typed, ...change }));
            }}
          />
        ) : choices.error ? (
          <ErrorState
            title={t('sample.errorTitle')}
            error={choices.error}
            headingLevel={3}
            onRetry={() => void choices.refetch()}
          />
        ) : (
          <Skeleton />
        )}
      </form>
    </Dialog>
  );
}
