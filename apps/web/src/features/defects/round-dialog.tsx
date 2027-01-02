import type { CreateSnagListRequest, SnagChoices } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextField } from '../../components/ui';
import { useNames } from '../quality/names';
import { CommandError } from './command-error';

/** A new round of snagging on a building, floor or zone. */
export function RoundDialog({
  places,
  isBusy,
  error,
  onClose,
  onSave,
}: {
  readonly places: SnagChoices['locations'];
  readonly isBusy: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  readonly onSave: (body: CreateSnagListRequest) => void;
}) {
  const { t } = useTranslation('defects');
  const { path } = useNames();
  const form = useId();
  const [nameEn, setNameEn] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [place, setPlace] = useState('');
  const [isTried, setTried] = useState(false);
  const missing = (value: string) =>
    isTried && value.trim() === '' ? t('form.required') : undefined;

  const save = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (nameEn.trim() === '' || place === '') return;
    onSave({
      nameEn: nameEn.trim(),
      ...(nameAr.trim() === '' ? {} : { nameAr: nameAr.trim() }),
      scopeLocationNodeId: place,
    });
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('round.title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('form.close')}
          </Button>
          <Button type="submit" form={form} disabled={isBusy}>
            {t('round.save')}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={save} className="flex flex-col gap-3" noValidate>
        <TextField
          label={t('round.nameEn')}
          value={nameEn}
          error={missing(nameEn)}
          onChange={(event) => {
            setNameEn(event.target.value);
          }}
        />
        <TextField
          label={t('round.nameAr')}
          dir="rtl"
          value={nameAr}
          onChange={(event) => {
            setNameAr(event.target.value);
          }}
        />
        <Select
          label={t('round.place')}
          value={place}
          error={missing(place)}
          placeholder={t('form.choose')}
          options={places.map((node) => ({ value: node.id, label: path(node) }))}
          onChange={(event) => {
            setPlace(event.target.value);
          }}
        />
      </form>
      <CommandError error={error} />
    </Dialog>
  );
}
