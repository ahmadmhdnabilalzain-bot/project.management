import { STAMP_PURPOSES, type StampPurpose } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Select, TextField } from '../../../components/ui';
import { ImageField } from './image-field';

export interface StampEntry {
  readonly purpose: StampPurpose;
  readonly name: string;
  readonly textEn: string;
  readonly textAr: string;
  readonly imageBase64: string;
}

/**
 * The words and the image of a stamp. A new stamp also takes its purpose and name: `purposes` holds
 * the ones still free, and is absent for a new version of an existing stamp.
 */
export function StampDialog({
  title,
  purposes,
  error,
  isPending,
  onSave,
  onClose,
}: {
  readonly title: string;
  readonly purposes?: readonly StampPurpose[];
  readonly error: unknown;
  readonly isPending: boolean;
  readonly onSave: (entry: StampEntry) => void;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation(['stamps', 'setup']);
  const form = useId();
  const [purpose, setPurpose] = useState<StampPurpose>(purposes?.[0] ?? STAMP_PURPOSES[0]);
  const [name, setName] = useState('');
  const [textEn, setTextEn] = useState('');
  const [textAr, setTextAr] = useState('');
  const [imageBase64, setImage] = useState<string | null>(null);
  const [isAsked, setAsked] = useState(false);
  const isNew = purposes !== undefined;
  const missing = (value: string) =>
    isAsked && value.trim() === '' ? t('form.required') : undefined;

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setAsked(true);
    const hasText = [textEn, textAr, ...(isNew ? [name] : [])].every((v) => v.trim() !== '');
    if (!hasText || imageBase64 === null || isPending) return;
    onSave({
      purpose,
      name: name.trim(),
      textEn: textEn.trim(),
      textAr: textAr.trim(),
      imageBase64,
    });
  };

  return (
    <Dialog
      isOpen
      title={title}
      onClose={onClose}
      isDismissible={!isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isPending}>
            {t('setup:actions.cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={isPending}>
            {t('setup:actions.save')}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={submit} noValidate className="flex flex-col gap-4">
        {error !== null && <ErrorState title={t('setup:failed')} error={error} headingLevel={3} />}
        {isNew && (
          <>
            <Select
              label={t('form.purpose')}
              value={purpose}
              options={purposes.map((value) => ({ value, label: t(`purpose.${value}`) }))}
              onChange={(event) => {
                setPurpose(event.target.value as StampPurpose);
              }}
            />
            <TextField
              label={t('form.name')}
              value={name}
              required
              maxLength={120}
              error={missing(name)}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
          </>
        )}
        <TextField
          label={t('form.textEn')}
          value={textEn}
          required
          maxLength={200}
          dir="ltr"
          error={missing(textEn)}
          onChange={(event) => {
            setTextEn(event.target.value);
          }}
        />
        <TextField
          label={t('form.textAr')}
          value={textAr}
          required
          maxLength={200}
          dir="rtl"
          lang="ar"
          error={missing(textAr)}
          onChange={(event) => {
            setTextAr(event.target.value);
          }}
        />
        <ImageField isMissing={isAsked && imageBase64 === null} onChange={setImage} />
      </form>
    </Dialog>
  );
}
