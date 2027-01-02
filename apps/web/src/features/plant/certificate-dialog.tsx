import {
  createPlantCertificateSchema,
  mayCertify,
  PLANT_CERTIFICATE_TYPES,
  type PlantAssetDetail,
  type PlantCertificateType,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { FormDialog } from './form-dialog';
import { useAssetCommands } from './queries';

const FIELDS = [
  'issuingBody',
  'accreditationRef',
  'certificateNo',
  'serialNoOnCertificate',
  'validFrom',
  'validTo',
] as const;
type Field = (typeof FIELDS)[number];

export function CertificateDialog({
  projectId,
  asset,
  onClose,
}: {
  readonly projectId: string;
  readonly asset: PlantAssetDetail;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('plant');
  const { record } = useAssetCommands(useSignedInUser(), projectId, asset.id);
  const types = PLANT_CERTIFICATE_TYPES.filter((type) => mayCertify(asset.category, type));
  const [type, setType] = useState<PlantCertificateType>(types[0] ?? 'registration');
  const [draft, setDraft] = useState<Record<Field, string>>({
    issuingBody: '',
    accreditationRef: '',
    certificateNo: '',
    serialNoOnCertificate: asset.serialNo ?? '',
    validFrom: '',
    validTo: '',
  });
  const [invalid, setInvalid] = useState<ReadonlySet<string>>(new Set());

  const submit = () => {
    const parsed = createPlantCertificateSchema.safeParse({
      ...draft,
      accreditationRef: draft.accreditationRef.trim() || null,
      certificateType: type,
    });
    setInvalid(
      new Set(parsed.success ? [] : parsed.error.issues.map((issue) => String(issue.path[0]))),
    );
    if (parsed.success) record.mutate(parsed.data, { onSuccess: onClose });
  };

  return (
    <FormDialog
      title={t('certificate.add')}
      submitLabel={t('certificate.record')}
      onClose={onClose}
      isSaving={record.isPending}
      error={record.error}
      onSubmit={submit}
    >
      <Select
        label={t('certificate.type')}
        value={type}
        options={types.map((value) => ({ value, label: t(`certificateType.${value}`) }))}
        onChange={(event) => {
          setType(event.target.value as PlantCertificateType);
        }}
      />
      {FIELDS.map((field) => (
        <TextField
          key={field}
          type={field === 'validFrom' || field === 'validTo' ? 'date' : 'text'}
          label={t(`certificate.${field}`)}
          required={field !== 'accreditationRef'}
          value={draft[field]}
          error={invalid.has(field) ? t('form.check') : undefined}
          dir="auto"
          onChange={(event) => {
            const { value } = event.target;
            setDraft((before) => ({ ...before, [field]: value }));
          }}
        />
      ))}
    </FormDialog>
  );
}
