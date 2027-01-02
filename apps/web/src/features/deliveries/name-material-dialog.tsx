import type { DeliveryChoices } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select } from '../../components/ui';
import { CommandError } from './command-error';
import { useNames } from './names';

/** Which approved material a line received without one was. It is named once. */
export function NameMaterialDialog({
  materials,
  isBusy,
  error,
  onClose,
  onName,
}: {
  readonly materials: DeliveryChoices['materialSubmittals'];
  readonly isBusy: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  readonly onName: (materialSubmittalId: string) => void;
}) {
  const { t } = useTranslation('deliveries');
  const form = useId();
  const { material } = useNames();
  const [chosen, setChosen] = useState('');

  const save = (event: SyntheticEvent) => {
    event.preventDefault();
    if (chosen !== '') onName(chosen);
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('nameMaterial.title')}
      footer={(dismiss) => (
        <>
          <Button variant="secondary" onClick={dismiss}>
            {t('close')}
          </Button>
          <Button type="submit" form={form} disabled={isBusy || chosen === ''}>
            {t('nameMaterial.confirm')}
          </Button>
        </>
      )}
    >
      <form id={form} onSubmit={save} className="flex flex-col gap-3" noValidate>
        <p className="text-sm text-text-muted">{t('nameMaterial.hint')}</p>
        {materials.length === 0 ? (
          <p>{t('nameMaterial.none')}</p>
        ) : (
          <Select
            label={t('material')}
            placeholder={t('form.choose')}
            value={chosen}
            options={materials.map((one) => ({ value: one.id, label: material(one) }))}
            onChange={(event) => {
              setChosen(event.target.value);
            }}
          />
        )}
      </form>
      <CommandError error={error} />
    </Dialog>
  );
}
