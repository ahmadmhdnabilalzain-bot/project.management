import { PTW_TYPE_KEYS, type CreatePermit, type PermitChoices } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextArea, TextField } from '../../components/ui';
import { atSite, useNames } from '../quality/names';
import { CommandError } from './command-error';

const EMPTY = {
  type: '',
  locationNodeId: '',
  wbsNodeId: '',
  description: '',
  day: '',
  from: '07:00',
  to: '17:00',
};
type Values = typeof EMPTY;

/** A new request. The hours are the site's, whatever the clock of the device. */
export function PermitDialog({
  choices,
  isBusy,
  error,
  onClose,
  onSave,
}: {
  readonly choices: PermitChoices;
  readonly isBusy: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  readonly onSave: (body: CreatePermit) => void;
}) {
  const { t, i18n } = useTranslation('hse');
  const { path } = useNames();
  const form = useId();
  const [values, setValues] = useState(EMPTY);
  const [isTried, setTried] = useState(false);
  const set = (field: keyof Values) => (event: { target: { value: string } }) => {
    setValues((now) => ({ ...now, [field]: event.target.value }));
  };
  const missing = (field: keyof Values) =>
    isTried && values[field].trim() === '' ? t('permit.required') : undefined;
  const endsFirst = values.from >= values.to;

  const save = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    const type = PTW_TYPE_KEYS.find((one) => one === values.type);
    const blank = Object.values(values).some((value) => value.trim() === '');
    if (type === undefined || blank || endsFirst) return;
    onSave({
      type,
      locationNodeId: values.locationNodeId,
      wbsNodeId: values.wbsNodeId,
      description: values.description.trim(),
      lang: i18n.resolvedLanguage === 'ar' ? 'ar' : 'en',
      validFrom: atSite(values.day, values.from),
      validTo: atSite(values.day, values.to),
    });
  };

  const nodes = (list: PermitChoices['locations']) =>
    list.map((node) => ({ value: node.id, label: path(node) }));

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('permit.newTitle')}
      description={t('permit.siteClock')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('permit.close')}
          </Button>
          <Button type="submit" form={form} disabled={isBusy}>
            {t('permit.saveDraft')}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={save} className="flex flex-col gap-3" noValidate>
        <Select
          label={t('permit.type')}
          value={values.type}
          error={missing('type')}
          placeholder={t('permit.choose')}
          options={PTW_TYPE_KEYS.map((value) => ({ value, label: t(`permit.kind.${value}`) }))}
          onChange={set('type')}
        />
        <Select
          label={t('permit.place')}
          value={values.locationNodeId}
          error={missing('locationNodeId')}
          placeholder={t('permit.choose')}
          options={nodes(choices.locations)}
          onChange={set('locationNodeId')}
        />
        <Select
          label={t('permit.workPackage')}
          value={values.wbsNodeId}
          error={missing('wbsNodeId')}
          placeholder={t('permit.choose')}
          options={nodes(choices.workPackages)}
          onChange={set('wbsNodeId')}
        />
        <TextArea
          label={t('permit.description')}
          value={values.description}
          error={missing('description')}
          onChange={set('description')}
        />
        <TextField
          label={t('permit.day')}
          type="date"
          value={values.day}
          error={missing('day')}
          onChange={set('day')}
        />
        <div className="grid grid-cols-2 gap-3">
          <TextField
            label={t('permit.from')}
            type="time"
            value={values.from}
            onChange={set('from')}
          />
          <TextField
            label={t('permit.to')}
            type="time"
            value={values.to}
            error={isTried && endsFirst ? t('permit.endsFirst') : undefined}
            onChange={set('to')}
          />
        </div>
      </form>
      <CommandError error={error} />
    </Dialog>
  );
}
