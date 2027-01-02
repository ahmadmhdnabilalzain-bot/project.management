import type { DocumentTypeResponse } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TextField } from '../../components/ui';

const orNull = (value: string) => (value.trim() === '' ? null : value.trim());

interface Renewed {
  readonly issuer?: string | null;
  readonly issuingBody?: string | null;
}

/** What is typed from a paper: its number, who issued it and its dates, and what is missing. */
export function usePaperFields(
  isCompany: boolean,
  type: DocumentTypeResponse | undefined,
  renewed?: Renewed,
) {
  const [number, setNumber] = useState('');
  const [issuer, setIssuer] = useState(renewed?.issuer ?? renewed?.issuingBody ?? '');
  const [issueDate, setIssueDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  // A trade licence expires when the company's record says so: the paper carries no date.
  const isDatedByCompany = type?.expirySource === 'organisation_licence';
  const needsNumber = !isCompany && type?.numberRequired === true;
  const needsExpiry = !isDatedByCompany && type?.hasExpiry === true;
  return {
    isCompany,
    type,
    number,
    setNumber,
    issuer,
    setIssuer,
    issueDate,
    setIssueDate,
    expiryDate,
    setExpiryDate,
    isDatedByCompany,
    needsNumber,
    needsExpiry,
    isIncomplete: (needsNumber && number.trim() === '') || (needsExpiry && expiryDate === ''),
    body: () => ({
      ...(isCompany
        ? { referenceNo: orNull(number), issuer: orNull(issuer) }
        : { number: orNull(number), issuingBody: orNull(issuer) }),
      issueDate: orNull(issueDate),
      expiryDate: isDatedByCompany ? null : orNull(expiryDate),
    }),
  };
}

export function PaperFields({
  fields,
  isMissing,
}: {
  readonly fields: ReturnType<typeof usePaperFields>;
  /** Saving was tried with something missing. */
  readonly isMissing: boolean;
}) {
  const { t } = useTranslation('company-papers');
  const required = (isEmpty: boolean) => (isMissing && isEmpty ? t('required') : undefined);
  return (
    <>
      {(fields.isCompany || fields.type?.hasNumber !== false) && (
        <TextField
          label={t(fields.isCompany ? 'paper.reference' : 'paper.number')}
          dir="ltr"
          autoComplete="off"
          required={fields.needsNumber}
          value={fields.number}
          error={required(fields.needsNumber && fields.number.trim() === '')}
          onChange={(event) => {
            fields.setNumber(event.target.value);
          }}
        />
      )}
      <TextField
        label={t('paper.issuer')}
        value={fields.issuer}
        onChange={(event) => {
          fields.setIssuer(event.target.value);
        }}
      />
      <TextField
        label={t('paper.issued')}
        type="date"
        value={fields.issueDate}
        onChange={(event) => {
          fields.setIssueDate(event.target.value);
        }}
      />
      {fields.isDatedByCompany ? (
        <p className="text-sm text-text-muted">{t('paper.datedByCompany')}</p>
      ) : (
        <TextField
          label={t('paper.expires')}
          type="date"
          required={fields.needsExpiry}
          value={fields.expiryDate}
          error={required(fields.needsExpiry && fields.expiryDate === '')}
          onChange={(event) => {
            fields.setExpiryDate(event.target.value);
          }}
        />
      )}
    </>
  );
}
