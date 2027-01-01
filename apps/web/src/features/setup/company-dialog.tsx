import { PARTY_TYPES, type CreateCompany, type PartyType } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useCreateCompany } from './queries';

export function CompanyDialog({ onClose }: { readonly onClose: () => void }) {
  const { t } = useTranslation(['setup', 'shell']);
  const form = useId();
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
    create.mutate(body, { onSuccess: onClose });
  };
  const toggle = (type: PartyType) => {
    setTypes((chosen) =>
      chosen.includes(type) ? chosen.filter((one) => one !== type) : [...chosen, type],
    );
  };

  return (
    <Dialog
      isOpen
      title={t('companyForm.title')}
      onClose={onClose}
      isDismissible={!create.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={create.isPending}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={create.isPending}>
            {t('actions.save')}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={submit} noValidate className="flex flex-col gap-4">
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
          <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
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
    </Dialog>
  );
}
