import {
  PLANT_CAPACITY_UNITS,
  PLANT_CATEGORIES,
  PLANT_OWNERSHIP,
  type PlantAssetDetail,
  type PlantAssetList,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, TextField } from '../../components/ui';
import { useShownProject } from '../../shell/projects';
import { useSignedInUser } from '../auth/session-context';
import { draftOf, needsSerial, readDraft, type AssetDraft, type AssetField } from './asset-draft';
import { FormDialog } from './form-dialog';
import { useAssetCommands, useRegisterAsset } from './queries';
import { usePlantNames } from './text';

interface DialogProps {
  readonly projectId: string;
  readonly choices: PlantAssetList['choices'];
  readonly onClose: () => void;
  /** Left out: a new machine is registered. */
  readonly asset?: PlantAssetDetail;
  readonly onRegistered?: (asset: PlantAssetDetail) => void;
}

/** Registers a machine, or changes what is recorded of one. */
export function AssetDialog({ projectId, choices, onClose, asset, onRegistered }: DialogProps) {
  const { t } = useTranslation('plant');
  const names = usePlantNames();
  const user = useSignedInUser();
  const own = useShownProject()?.organisationId ?? '';
  const register = useRegisterAsset(user, projectId);
  const { update } = useAssetCommands(user, projectId, asset?.id ?? '');
  const command = asset ? update : register;
  // What the person saw when they started: a change meanwhile is refused, not overwritten.
  const [seen] = useState(asset?.rowVersion ?? 0);
  const [draft, setDraft] = useState(() =>
    draftOf(asset, choices.users.some((one) => one.organisationId === own) ? own : ''),
  );
  const [invalid, setInvalid] = useState<ReadonlySet<AssetField>>(new Set());
  const category = asset?.category ?? draft.category;
  const set = <K extends AssetField>(field: K, value: AssetDraft[K]) => {
    setDraft((before) => ({ ...before, [field]: value }));
  };

  const submit = () => {
    if (asset) {
      const read = readDraft({ ...draft, category }, false);
      setInvalid(read.invalid ?? new Set());
      if (read.body) update.mutate({ body: read.body, ifMatch: seen }, { onSuccess: onClose });
      return;
    }
    const read = readDraft(draft, true);
    setInvalid(read.invalid ?? new Set());
    if (!read.body) return;
    register.mutate(read.body, {
      onSuccess: (registered) => {
        onClose();
        onRegistered?.(registered);
      },
    });
  };
  const error = (field: AssetField) => (invalid.has(field) ? t('form.check') : undefined);
  const text = (field: 'makeModel' | 'serialNo' | 'plateNo', required = false) => (
    <TextField
      label={t(`form.${field}`)}
      required={required}
      value={draft[field]}
      error={error(field)}
      dir="auto"
      onChange={(event) => {
        set(field, event.target.value);
      }}
    />
  );
  const companies = (field: 'userOrgId' | 'ownerOrgId', options: typeof choices.users) => (
    <Select
      label={t(`form.${field}`)}
      required
      value={draft[field]}
      error={error(field)}
      placeholder={t('form.choose')}
      options={options.map((one) => ({ value: one.organisationId, label: names.company(one) }))}
      onChange={(event) => {
        set(field, event.target.value);
      }}
    />
  );

  return (
    <FormDialog
      title={t(asset ? 'edit' : 'new')}
      submitLabel={t(asset ? 'form.save' : 'form.register')}
      onClose={onClose}
      isSaving={command.isPending}
      error={command.error}
      onSubmit={submit}
    >
      {!asset && (
        <>
          <Select
            label={t('form.category')}
            required
            value={draft.category}
            error={error('category')}
            placeholder={t('form.choose')}
            options={PLANT_CATEGORIES.map((value) => ({ value, label: t(`category.${value}`) }))}
            onChange={(event) => {
              set('category', event.target.value as AssetDraft['category']);
            }}
          />
          <Select
            label={t('form.ownership')}
            value={draft.ownership}
            options={PLANT_OWNERSHIP.map((value) => ({ value, label: t(`ownership.${value}`) }))}
            onChange={(event) => {
              set('ownership', event.target.value as AssetDraft['ownership']);
            }}
          />
        </>
      )}
      {text('makeModel', true)}
      {text('serialNo', needsSerial(category))}
      {text('plateNo')}
      {companies('userOrgId', choices.users)}
      {!asset && companies('ownerOrgId', choices.owners)}
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          label={t('form.capacity')}
          inputMode="decimal"
          value={draft.capacity}
          error={error('capacity')}
          onChange={(event) => {
            set('capacity', event.target.value);
          }}
        />
        <Select
          label={t('form.unit')}
          value={draft.unit}
          error={error('unit')}
          placeholder={t('form.choose')}
          options={PLANT_CAPACITY_UNITS.map((value) => ({ value, label: t(`unit.${value}`) }))}
          onChange={(event) => {
            set('unit', event.target.value as AssetDraft['unit']);
          }}
        />
        <TextField
          label={t('form.year')}
          inputMode="numeric"
          value={draft.year}
          error={error('year')}
          onChange={(event) => {
            set('year', event.target.value);
          }}
        />
        <TextField
          type="date"
          label={t('form.expectedReleaseOn')}
          value={draft.expectedReleaseOn}
          error={error('expectedReleaseOn')}
          onChange={(event) => {
            set('expectedReleaseOn', event.target.value);
          }}
        />
      </div>
    </FormDialog>
  );
}
