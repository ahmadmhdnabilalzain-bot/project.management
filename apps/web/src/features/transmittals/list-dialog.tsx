import {
  DISTRIBUTION_DOCUMENT_TYPES,
  type DistributionList,
  TRANSMITTAL_PURPOSES,
} from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { DISCIPLINE_CODES, DISCIPLINES } from '../document-control/disciplines';
import { CommandError } from '../submittals/command-error';
import { AddresseeFields, addresseesOf, type Addressing } from './addressee-fields';
import { CheckRow } from './check-row';
import { useSaveList, useTransmittalChoices } from './queries';

const valuesOf = (list: DistributionList | undefined) => ({
  name: list?.name ?? '',
  purposeDefault: list?.purposeDefault ?? 'for_information',
  docTypes: list?.docTypes ?? [],
  disciplines: list?.disciplines ?? [],
  addressing: Object.fromEntries(
    (list?.members ?? []).map((member) => [member.participantId, member.kind]),
  ) as Addressing,
});

const toggled = <T,>(items: readonly T[], item: T, isOn: boolean): T[] =>
  isOn ? [...items, item] : items.filter((other) => other !== item);

/** A new list, or a change to one. Mounted while open, so it starts from the list as read. */
export function ListDialog({
  projectId,
  list,
  onClose,
}: {
  readonly projectId: string;
  readonly list: DistributionList | undefined;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const form = useId();
  const choices = useTransmittalChoices(user, projectId, '');
  const save = useSaveList(user, projectId);
  // The version this form started from: a change made meanwhile is refused, not overwritten.
  const [base] = useState(list);
  const [values, setValues] = useState(() => valuesOf(list));
  const [isChecked, setChecked] = useState(false);
  const members = addresseesOf(values.addressing);
  const name = values.name.trim();

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setChecked(true);
    if (name === '' || members.length === 0) return;
    const { addressing: _, ...rest } = values;
    save.mutate({ list: base, body: { ...rest, name, members } }, { onSuccess: onClose });
  };

  return (
    <Dialog
      isOpen
      title={t(list ? 'transmittals.editList' : 'transmittals.newList')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('submittals.cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={save.isPending}>
            {t('submittals.save')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-4">
        {save.error && <CommandError error={save.error} />}
        {choices.error && <CommandError error={choices.error} />}
        <TextField
          label={t('transmittals.listName')}
          required
          dir="auto"
          maxLength={120}
          value={values.name}
          error={isChecked && name === '' ? t('rfi.formError.required') : undefined}
          onChange={(event) => {
            setValues({ ...values, name: event.target.value });
          }}
        />
        <AddresseeFields
          companies={choices.data?.addressees ?? []}
          value={values.addressing}
          error={isChecked && members.length === 0 ? t('transmittals.needCompany') : undefined}
          onChange={(addressing) => {
            setValues({ ...values, addressing });
          }}
        />
        <Select
          label={t('transmittals.purposeLabel')}
          options={TRANSMITTAL_PURPOSES.map((purpose) => ({
            value: purpose,
            label: t(`transmittals.purpose.${purpose}`),
          }))}
          value={values.purposeDefault}
          onChange={(event) => {
            setValues({
              ...values,
              purposeDefault: event.target.value as DistributionList['purposeDefault'],
            });
          }}
        />
        <fieldset>
          <legend className="font-medium">{t('transmittals.docTypes')}</legend>
          <p className="text-sm text-text-muted">{t('transmittals.noneMeansAll')}</p>
          {DISTRIBUTION_DOCUMENT_TYPES.map((type) => (
            <CheckRow
              key={type}
              checked={values.docTypes.includes(type)}
              onChange={(isOn) => {
                setValues({ ...values, docTypes: toggled(values.docTypes, type, isOn) });
              }}
            >
              {t(`transmittals.docType.${type}`)}
            </CheckRow>
          ))}
        </fieldset>
        <fieldset>
          <legend className="font-medium">{t('transmittals.disciplines')}</legend>
          <p className="text-sm text-text-muted">{t('transmittals.noneMeansAll')}</p>
          {DISCIPLINES.map((discipline) => {
            const code = (
              DISCIPLINE_CODES[discipline][2] ?? DISCIPLINE_CODES[discipline][0]
            ).toUpperCase();
            return (
              <CheckRow
                key={discipline}
                checked={values.disciplines.includes(code)}
                onChange={(isOn) => {
                  setValues({ ...values, disciplines: toggled(values.disciplines, code, isOn) });
                }}
              >
                {t(`discipline.${discipline}`)}
              </CheckRow>
            );
          })}
        </fieldset>
      </form>
    </Dialog>
  );
}
