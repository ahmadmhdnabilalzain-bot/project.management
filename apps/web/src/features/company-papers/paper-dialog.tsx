import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, TextField } from '../../components/ui';
import { FormDialog } from './form-dialog';
import type { Paper, PaperOwner, usePaperChanges } from './queries';
import { usePaperWords } from './words';

export type PaperRequest = { readonly renews: Paper } | { readonly adds: true };

const orNull = (value: string) => (value.trim() === '' ? null : value.trim());

/** Adds a paper, or renews one: the dates and the numbers printed on it. */
export function PaperDialog({
  owner,
  request,
  changes,
  companyOrganisationId,
  onClose,
}: {
  readonly owner: PaperOwner;
  readonly request: PaperRequest;
  readonly changes: ReturnType<typeof usePaperChanges>;
  /** For a company paper: whose it is. */
  readonly companyOrganisationId?: string;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('company-papers');
  const words = usePaperWords();
  const renewed = 'renews' in request ? request.renews : undefined;
  const isCompany = owner === 'company';
  const [typeId, setTypeId] = useState(renewed?.documentTypeId ?? '');
  const [number, setNumber] = useState('');
  const [issuer, setIssuer] = useState(
    (renewed && ('issuer' in renewed ? renewed.issuer : renewed.issuingBody)) ?? '',
  );
  const [issueDate, setIssueDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [isMissing, setMissing] = useState(false);
  const type = words.types.find((each) => each.id === typeId);
  const action = renewed ? changes.renew : changes.add;

  const save = () => {
    const needsNumber = !isCompany && type?.numberRequired === true && number.trim() === '';
    const needsExpiry = type?.hasExpiry === true && expiryDate === '';
    if (typeId === '' || needsNumber || needsExpiry) {
      setMissing(true);
      return;
    }
    const fields = {
      ...(isCompany
        ? { referenceNo: orNull(number), issuer: orNull(issuer) }
        : { number: orNull(number), issuingBody: orNull(issuer) }),
      issueDate: orNull(issueDate),
      expiryDate: orNull(expiryDate),
    };
    const done = { onSuccess: onClose };
    if (renewed) changes.renew.mutate({ paper: renewed, body: fields }, done);
    else {
      changes.add.mutate(
        {
          documentTypeId: typeId,
          ...(isCompany ? { companyOrganisationId } : {}),
          ...fields,
        },
        done,
      );
    }
  };

  const required = (isEmpty: boolean) => (isMissing && isEmpty ? t('required') : undefined);
  return (
    <FormDialog
      title={
        renewed
          ? t('paper.renewTitle', { type: words.typeName(typeId) })
          : t(isCompany ? 'company.add' : 'person.add')
      }
      description={t('paper.noScan')}
      submitLabel={t('paper.save')}
      isSaving={action.isPending}
      error={action.error}
      onSubmit={save}
      onClose={onClose}
    >
      {!renewed && (
        <Select
          label={t('paper.type')}
          required
          placeholder={t('paper.chooseType')}
          value={typeId}
          error={required(typeId === '')}
          options={words.types
            .filter(
              (each) => each.active && each.subjectKind === (isCompany ? 'company' : 'person'),
            )
            .map((each) => ({ value: each.id, label: words.named(each) }))}
          onChange={(event) => {
            setTypeId(event.target.value);
          }}
        />
      )}
      {(isCompany || type?.hasNumber !== false) && (
        <TextField
          label={t(isCompany ? 'paper.reference' : 'paper.number')}
          dir="ltr"
          autoComplete="off"
          required={!isCompany && type?.numberRequired === true}
          value={number}
          error={required(!isCompany && type?.numberRequired === true && number.trim() === '')}
          onChange={(event) => {
            setNumber(event.target.value);
          }}
        />
      )}
      <TextField
        label={t('paper.issuer')}
        value={issuer}
        onChange={(event) => {
          setIssuer(event.target.value);
        }}
      />
      <TextField
        label={t('paper.issued')}
        type="date"
        value={issueDate}
        onChange={(event) => {
          setIssueDate(event.target.value);
        }}
      />
      <TextField
        label={t('paper.expires')}
        type="date"
        required={type?.hasExpiry === true}
        value={expiryDate}
        error={required(type?.hasExpiry === true && expiryDate === '')}
        onChange={(event) => {
          setExpiryDate(event.target.value);
        }}
      />
    </FormDialog>
  );
}
