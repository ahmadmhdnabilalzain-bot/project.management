import type { AssignSnagRequest, SnagChoices } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select } from '../../components/ui';
import { useNames } from '../quality/names';
import { CommandError } from './command-error';

/** Who puts it right. A company without a sign-in is repaired for by a main contractor. */
export function AssignDialog({
  companies,
  mainContractors,
  isBusy,
  error,
  onClose,
  onSave,
}: Pick<SnagChoices, 'companies' | 'mainContractors'> & {
  readonly isBusy: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  readonly onSave: (body: AssignSnagRequest) => void;
}) {
  const { t } = useTranslation('defects');
  const { name } = useNames();
  const form = useId();
  const [companyId, setCompany] = useState('');
  const [fixerId, setFixer] = useState('');
  const [isTried, setTried] = useState(false);
  const chosen = companies.find((one) => one.id === companyId);
  // Only one main contractor, or a company that signs in, leaves nothing to choose.
  const asksFixer = chosen?.signsIn === false && mainContractors.length > 1;

  const save = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (companyId === '' || (asksFixer && fixerId === '')) return;
    onSave({ assignedOrgId: companyId, ...(asksFixer ? { fixingOrgId: fixerId } : {}) });
  };
  const options = (list: readonly (typeof mainContractors)[number][]) =>
    list.map((one) => ({ value: one.id, label: name(one) }));

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('assign.title')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('form.close')}
          </Button>
          <Button type="submit" form={form} disabled={isBusy}>
            {t('assign.save')}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={save} className="flex flex-col gap-3" noValidate>
        <Select
          label={t('assign.company')}
          value={companyId}
          error={isTried && companyId === '' ? t('form.required') : undefined}
          placeholder={t('form.choose')}
          options={options(companies)}
          onChange={(event) => {
            setCompany(event.target.value);
          }}
        />
        {asksFixer && (
          <Select
            label={t('assign.fixer')}
            hint={t('assign.fixerHint')}
            value={fixerId}
            error={isTried && fixerId === '' ? t('form.required') : undefined}
            placeholder={t('form.choose')}
            options={options(mainContractors)}
            onChange={(event) => {
              setFixer(event.target.value);
            }}
          />
        )}
      </form>
      <CommandError error={error} />
    </Dialog>
  );
}
