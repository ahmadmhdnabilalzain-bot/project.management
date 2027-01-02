import type { PlantAssetDetail, PlantLocation } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { FormDialog } from './form-dialog';
import { useAssetCommands } from './queries';
import { usePlantNames } from './text';

interface DialogProps {
  readonly projectId: string;
  readonly asset: PlantAssetDetail;
  readonly onClose: () => void;
}

export function MoveDialog({
  projectId,
  asset,
  places,
  onClose,
}: DialogProps & { readonly places: readonly PlantLocation[] }) {
  const { t } = useTranslation('plant');
  const names = usePlantNames();
  const { move } = useAssetCommands(useSignedInUser(), projectId, asset.id);
  const [seen] = useState(asset.rowVersion);
  const [locationId, setLocationId] = useState('');
  const [isChecked, setChecked] = useState(false);
  return (
    <FormDialog
      title={t('move.title')}
      submitLabel={t('move.submit')}
      onClose={onClose}
      isSaving={move.isPending}
      error={move.error}
      onSubmit={() => {
        setChecked(true);
        if (locationId !== '') {
          move.mutate({ locationId, ifMatch: seen }, { onSuccess: onClose });
        }
      }}
    >
      <Select
        label={t('register.place')}
        required
        {...(places.length === 0 ? { hint: t('move.noPlaces') } : {})}
        value={locationId}
        error={isChecked && locationId === '' ? t('form.check') : undefined}
        placeholder={t('form.choose')}
        options={places.map((place) => ({
          value: place.id,
          label: `${place.code} · ${names.place(place)}`,
        }))}
        onChange={(event) => {
          setLocationId(event.target.value);
        }}
      />
    </FormDialog>
  );
}

/** Leaving the site cannot be undone, so it is asked once. */
export function DemobiliseDialog({ projectId, asset, onClose }: DialogProps) {
  const { t } = useTranslation('plant');
  const { demobilise } = useAssetCommands(useSignedInUser(), projectId, asset.id);
  const [seen] = useState(asset.rowVersion);
  return (
    <FormDialog
      title={t('demobilise.title')}
      submitLabel={t('demobilise.submit')}
      onClose={onClose}
      isSaving={demobilise.isPending}
      error={demobilise.error}
      onSubmit={() => {
        demobilise.mutate(seen, { onSuccess: onClose });
      }}
    >
      <p>{t('demobilise.body', { ref: asset.ref })}</p>
    </FormDialog>
  );
}
