import {
  CUSTODY_EVENT_KINDS,
  CUSTODY_PLACE_KINDS,
  MAX_CUSTODY_NOTE,
  MAX_CUSTODY_PLACE,
} from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextArea, TextField } from '../../../components/ui';
import { useSignedInUser } from '../../auth/session-context';
import { CommandError } from '../../submittals/command-error';
import { useLocalName } from '../names';
import {
  checkCustody,
  EMPTY_CUSTODY,
  isEnding,
  type CustodyErrors,
  type CustodyField,
} from './custody-form';
import { useChoices, useRecordCustody } from './queries';

/** Records where the approved sample is now. */
export function CustodyDialog({
  projectId,
  entryId,
  onClose,
}: {
  readonly projectId: string;
  readonly entryId: string;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const form = useId();
  const name = useLocalName();
  const choices = useChoices(user, projectId);
  const record = useRecordCustody(user, projectId, entryId);
  const [values, setValues] = useState(EMPTY_CUSTODY);
  const [errors, setErrors] = useState<CustodyErrors>({});
  const set = (field: CustodyField) => (event: { target: { value: string } }) => {
    setValues({ ...values, [field]: event.target.value });
  };
  const message = (field: CustodyField) => {
    const error = errors[field];
    return error ? t(`sample.formError.${error}`) : undefined;
  };

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const checked = checkCustody(values);
    setErrors(checked.errors ?? {});
    if (checked.request) record.mutate(checked.request, { onSuccess: onClose });
  };

  return (
    <Dialog
      isOpen
      title={t('approved.custody.record')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('submittals.cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={record.isPending}>
            {t('submittals.save')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {record.error && <CommandError error={record.error} />}
        {choices.error && <CommandError error={choices.error} />}
        <Select
          label={t('approved.custody.what')}
          required
          options={CUSTODY_EVENT_KINDS.map((kind) => ({
            value: kind,
            label: t(`approved.event.${kind}`),
          }))}
          value={values.eventKind}
          onChange={set('eventKind')}
        />
        {!isEnding(values.eventKind) && (
          <>
            <Select
              label={t('approved.custody.placeKind')}
              required
              placeholder={t('sample.choose')}
              options={CUSTODY_PLACE_KINDS.map((kind) => ({
                value: kind,
                label: t(`approved.placeKind.${kind}`),
              }))}
              value={values.placeKind}
              error={message('placeKind')}
              onChange={set('placeKind')}
            />
            <TextField
              label={t('approved.custody.placeText')}
              required
              dir="auto"
              maxLength={MAX_CUSTODY_PLACE}
              value={values.placeText}
              error={message('placeText')}
              onChange={set('placeText')}
            />
          </>
        )}
        <Select
          label={t('approved.custody.holder')}
          required
          placeholder={t('sample.choose')}
          options={(choices.data?.companies ?? []).map((company) => ({
            value: company.id,
            label: name(company),
          }))}
          value={values.holderOrganisationId}
          error={message('holderOrganisationId')}
          onChange={set('holderOrganisationId')}
        />
        <TextArea
          label={t('approved.custody.note')}
          dir="auto"
          rows={3}
          maxLength={MAX_CUSTODY_NOTE}
          value={values.note}
          error={message('note')}
          onChange={set('note')}
        />
      </form>
    </Dialog>
  );
}
