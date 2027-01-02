import {
  PROJECT_REFERENCE_MAX_LENGTH,
  type ProjectReferences,
  type SetProjectReferences,
} from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useSaveReferences } from './references-queries';
import { REFERENCE_FIELDS, type ReferenceField } from './reference-fields';

const written = (value: string): string | null => value.trim() || null;

export function ReferencesDialog({
  projectId,
  references,
  onClose,
}: {
  readonly projectId: string;
  readonly references: ProjectReferences;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('setup');
  const form = useId();
  const save = useSaveReferences(useSignedInUser(), projectId);
  const [values, setValues] = useState<Record<ReferenceField, string>>(() => ({
    plotNumber: references.plotNumber ?? '',
    area: references.area ?? '',
    permitReference: references.permitReference ?? '',
    registrationReference: references.registrationReference ?? '',
  }));

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    const body: SetProjectReferences = {
      plotNumber: written(values.plotNumber),
      area: written(values.area),
      permitReference: written(values.permitReference),
      registrationReference: written(values.registrationReference),
    };
    save.mutate({ body, rowVersion: references.rowVersion }, { onSuccess: onClose });
  };

  return (
    <Dialog
      isOpen
      title={t('references.title')}
      onClose={onClose}
      isDismissible={!save.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={save.isPending}>
            {t('actions.save')}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={submit} noValidate className="flex flex-col gap-4">
        <p className="text-sm text-text-muted">{t('references.hint')}</p>
        {save.error !== null && (
          <ErrorState title={t('failed')} error={save.error} headingLevel={3} />
        )}
        {REFERENCE_FIELDS.map((field) => (
          <TextField
            key={field}
            label={t(`references.${field}`)}
            hint={field === 'area' ? t('references.areaHint') : undefined}
            value={values[field]}
            maxLength={PROJECT_REFERENCE_MAX_LENGTH}
            dir="auto"
            onChange={(event) => {
              const { value } = event.target;
              setValues((held) => ({ ...held, [field]: value }));
            }}
          />
        ))}
      </form>
    </Dialog>
  );
}
