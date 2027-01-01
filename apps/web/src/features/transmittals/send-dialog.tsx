import {
  TRANSMITTAL_PURPOSES,
  type TransmittalChoices,
  type TransmittalDetail,
} from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextField } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from '../submittals/command-error';
import { AddresseeFields, addresseesOf, type Addressing } from './addressee-fields';
import { FileChoices } from './file-choices';
import { TRANSMITTAL_PERMISSIONS } from './permissions';
import { useDistributionLists, useSend, useTransmittalChoices, type Sending } from './queries';

type Purpose = (typeof TRANSMITTAL_PURPOSES)[number];

interface Values {
  readonly listId: string;
  readonly addressing: Addressing;
  /** Empty with a list: its own purpose. */
  readonly purpose: Purpose | '';
  readonly responseBy: string;
  readonly files: ReadonlyMap<string, TransmittalChoices['files'][number]>;
}

const EMPTY: Values = {
  listId: '',
  addressing: {},
  purpose: '',
  responseBy: '',
  files: new Map(),
};

function errorsOf(values: Values) {
  return {
    files: values.files.size === 0,
    companies: values.listId === '' && addresseesOf(values.addressing).length === 0,
    purpose: values.listId === '' && values.purpose === '',
  };
}

function sendingOf(values: Values): Sending | undefined {
  const common = {
    items: [...values.files.keys()].map((attachmentId) => ({ attachmentId })),
    ...(values.responseBy === '' ? {} : { responseRequiredBy: values.responseBy }),
  };
  const purpose = values.purpose === '' ? undefined : values.purpose;
  if (values.listId !== '') {
    return {
      fromList: true,
      body: { ...common, distributionListId: values.listId, ...(purpose ? { purpose } : {}) },
    };
  }
  if (purpose === undefined) return undefined;
  return {
    fromList: false,
    body: { ...common, purpose, recipients: addresseesOf(values.addressing) },
  };
}

/** Sends files the companies addressed may already read. Mounted while open. */
export function SendDialog({
  projectId,
  onClose,
  onSent,
}: {
  readonly projectId: string;
  readonly onClose: () => void;
  readonly onSent: (sent: TransmittalDetail) => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const form = useId();
  const [search, setSearch] = useState('');
  const [values, setValues] = useState(EMPTY);
  const [isChecked, setChecked] = useState(false);
  const choices = useTransmittalChoices(user, projectId, search);
  // The lists are read only by who keeps them.
  const lists = useDistributionLists(user, projectId, useCan()(TRANSMITTAL_PERMISSIONS.create));
  const send = useSend(user, projectId);
  const errors = errorsOf(values);

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setChecked(true);
    const sending = sendingOf(values);
    if (Object.values(errors).some(Boolean) || sending === undefined) return;
    send.mutate(sending, { onSuccess: onSent });
  };

  return (
    <Dialog
      isOpen
      title={t('transmittals.send')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('submittals.cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={send.isPending}>
            {t('transmittals.sendNow')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-4">
        {send.error && <CommandError error={send.error} />}
        {choices.error && <CommandError error={choices.error} />}
        {(lists.data?.length ?? 0) > 0 && (
          <Select
            label={t('transmittals.list')}
            placeholder={t('transmittals.noList')}
            options={(lists.data ?? []).map(({ id, name }) => ({ value: id, label: name }))}
            value={values.listId}
            onChange={(event) => {
              setValues({ ...values, listId: event.target.value });
            }}
          />
        )}
        {values.listId === '' && (
          <AddresseeFields
            companies={choices.data?.addressees ?? []}
            value={values.addressing}
            error={isChecked && errors.companies ? t('transmittals.needCompany') : undefined}
            onChange={(addressing) => {
              setValues({ ...values, addressing });
            }}
          />
        )}
        <Select
          label={t('transmittals.purposeLabel')}
          placeholder={t(values.listId === '' ? 'transmittals.choose' : 'transmittals.ofList')}
          options={TRANSMITTAL_PURPOSES.map((purpose) => ({
            value: purpose,
            label: t(`transmittals.purpose.${purpose}`),
          }))}
          value={values.purpose}
          error={isChecked && errors.purpose ? t('transmittals.needPurpose') : undefined}
          onChange={(event) => {
            setValues({ ...values, purpose: event.target.value as Purpose | '' });
          }}
        />
        <TextField
          label={t('transmittals.responseBy')}
          type="date"
          value={values.responseBy}
          onChange={(event) => {
            setValues({ ...values, responseBy: event.target.value });
          }}
        />
        <FileChoices
          files={choices.data?.files ?? []}
          chosen={values.files}
          search={search}
          error={isChecked && errors.files ? t('transmittals.needFile') : undefined}
          onSearch={setSearch}
          onChange={(files) => {
            setValues({ ...values, files });
          }}
        />
      </form>
    </Dialog>
  );
}
