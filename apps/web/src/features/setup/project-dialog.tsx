import { HOST_PARTY_TYPES, type Company } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useCreateProject } from './queries';

const CODE = /^[A-Z0-9]{2,16}$/;

export function ProjectDialog({
  host,
  onClose,
}: {
  /** The host company, for what it can be on a project. */
  readonly host: Company | undefined;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation(['setup', 'shell']);
  const form = useId();
  const create = useCreateProject(useSignedInUser());
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const hostTypes = HOST_PARTY_TYPES.filter((type) => host?.partyTypes.includes(type));
  const [hostType, setHostType] = useState<string>('');
  const [isAsked, setAsked] = useState(false);
  const isCode = CODE.test(code);

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setAsked(true);
    if (name.trim() === '' || !isCode || create.isPending) return;
    const chosen = hostTypes.find((type) => type === hostType) ?? hostTypes[0];
    create.mutate(
      {
        name: name.trim(),
        code,
        ...(chosen === undefined ? {} : { hostPartyType: chosen }),
      },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog
      isOpen
      title={t('projectForm.title')}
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
          label={t('projectForm.name')}
          value={name}
          required
          error={isAsked && name.trim() === '' ? t('projectForm.nameMissing') : undefined}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
        <TextField
          label={t('projectForm.code')}
          hint={t('projectForm.codeHint')}
          value={code}
          required
          dir="ltr"
          error={isAsked && !isCode ? t('projectForm.codeWrong') : undefined}
          onChange={(event) => {
            setCode(event.target.value.toUpperCase());
          }}
        />
        {hostTypes.length > 1 && (
          <Select
            label={t('projectForm.hostAs')}
            value={hostType}
            options={hostTypes.map((type) => ({
              value: type,
              label: t(`shell:partyType.${type}`),
            }))}
            onChange={(event) => {
              setHostType(event.target.value);
            }}
          />
        )}
      </form>
    </Dialog>
  );
}
