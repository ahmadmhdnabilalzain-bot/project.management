import { useNavigate } from '@tanstack/react-router';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { BUILDER_KINDS, newDocument, type BuilderKind } from './model';
import { TEMPLATE_PATH } from './paths';
import { useCreateTemplate } from './queries';

export function NewDialog({ onClose }: { readonly onClose: () => void }) {
  const { t } = useTranslation('formBuilder');
  const form = useId();
  const create = useCreateTemplate(useSignedInUser());
  const navigate = useNavigate();
  const [en, setEn] = useState('');
  const [ar, setAr] = useState('');
  const [kind, setKind] = useState<BuilderKind>('inspection');
  const [isAsked, setAsked] = useState(false);
  const missing = (value: string) =>
    isAsked && value.trim() === '' ? t('new.nameMissing') : undefined;

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setAsked(true);
    if (en.trim() === '' || ar.trim() === '' || create.isPending) return;
    create.mutate(newDocument(kind, { en: en.trim(), ar: ar.trim() }), {
      onSuccess: ({ id }) => void navigate({ to: TEMPLATE_PATH, params: { definitionId: id } }),
    });
  };

  return (
    <Dialog
      isOpen
      title={t('new.title')}
      onClose={onClose}
      isDismissible={!create.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={create.isPending}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={create.isPending}>
            {t('new.create')}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={submit} noValidate className="flex flex-col gap-4">
        {create.error !== null && (
          <ErrorState title={t('failed')} error={create.error} headingLevel={3} />
        )}
        <TextField
          label={t('editor.titleEn')}
          value={en}
          required
          dir="ltr"
          error={missing(en)}
          onChange={(event) => {
            setEn(event.target.value);
          }}
        />
        <TextField
          label={t('editor.titleAr')}
          value={ar}
          required
          dir="rtl"
          lang="ar"
          error={missing(ar)}
          onChange={(event) => {
            setAr(event.target.value);
          }}
        />
        <Select
          label={t('library.kind')}
          hint={t(`new.kindHint.${kind}`)}
          value={kind}
          options={BUILDER_KINDS.map((value) => ({ value, label: t(`kind.${value}`) }))}
          onChange={(event) => {
            setKind(event.target.value as BuilderKind);
          }}
        />
      </form>
    </Dialog>
  );
}
