import { PARTY_TYPES, type CreateCompany, type PartyType } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useCreateCompany } from './queries';

export function CompanyDialog({
  isOpen,
  onClose,
}: {
  readonly isOpen: boolean;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('setup');
  const form = useId();
  const [isSaving, setSaving] = useState(false);
  return (
    <Dialog
      isOpen={isOpen}
      title={t('companyForm.title')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={isSaving}>
            {t('actions.save')}
          </Button>
        </>
      }
    >
      {/* Mounted only while open, so it starts empty. */}
      <CompanyForm id={form} onDone={onClose} onSaving={setSaving} />
    </Dialog>
  );
}

function CompanyForm({
  id,
  onDone,
  onSaving,
}: {
  readonly id: string;
  readonly onDone: () => void;
  readonly onSaving: (isSaving: boolean) => void;
}) {
  const { t } = useTranslation(['setup', 'shell']);
  const create = useCreateCompany(useSignedInUser());
  const [nameEn, setNameEn] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [types, setTypes] = useState<readonly PartyType[]>([]);
  const [isAsked, setAsked] = useState(false);
  const hasName = nameEn.trim() !== '';

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setAsked(true);
    if (!hasName || types.length === 0 || create.isPending) return;
    const body: CreateCompany = {
      legalNameEn: nameEn.trim(),
      legalNameAr: nameAr.trim() === '' ? null : nameAr.trim(),
      tradeLicenceNo: null,
      licenceExpiry: null,
      emirate: null,
      trn: null,
      partyTypes: [...types],
    };
    onSaving(true);
    create.mutate(body, {
      onSuccess: onDone,
      onSettled: () => {
        onSaving(false);
      },
    });
  };
  const toggle = (type: PartyType) => {
    setTypes((chosen) =>
      chosen.includes(type) ? chosen.filter((one) => one !== type) : [...chosen, type],
    );
  };

  return (
    <form id={id} onSubmit={submit} noValidate className="flex flex-col gap-4">
      {create.error !== null && (
        <ErrorState title={t('failed')} error={create.error} headingLevel={3} />
      )}
      <TextField
        label={t('companyForm.nameEn')}
        value={nameEn}
        required
        dir="ltr"
        error={isAsked && !hasName ? t('companyForm.nameMissing') : undefined}
        onChange={(event) => {
          setNameEn(event.target.value);
        }}
      />
      <TextField
        label={t('companyForm.nameAr')}
        value={nameAr}
        dir="rtl"
        lang="ar"
        onChange={(event) => {
          setNameAr(event.target.value);
        }}
      />
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm font-medium">{t('companyForm.types')}</legend>
        {isAsked && types.length === 0 && (
          <p role="alert" className="text-sm text-critical">
            {t('companyForm.typesMissing')}
          </p>
        )}
        <div className="grid max-h-56 grid-cols-1 gap-x-4 overflow-y-auto sm:grid-cols-2">
          {PARTY_TYPES.map((type) => (
            <label key={type} className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={types.includes(type)}
                onChange={() => {
                  toggle(type);
                }}
              />
              {t(`shell:partyType.${type}`)}
            </label>
          ))}
        </div>
      </fieldset>
    </form>
  );
}
