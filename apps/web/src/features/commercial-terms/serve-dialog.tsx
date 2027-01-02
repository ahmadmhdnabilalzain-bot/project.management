import {
  NOTICE_KINDS,
  NOTICE_SUBJECT_MAX,
  PERIOD_TERM_KEYS,
  TERM_CLAUSE_MAX,
  type NoticeKind,
  type NoticeList,
  type PeriodTermKey,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CompanyNames } from './company-name';
import { FormDialog } from './form-dialog';
import { useServeNotice } from './queries';

const EMPTY = { contractId: '', kind: '', subject: '', clause: '', servedOn: '', replyPeriod: '' };
type Draft = typeof EMPTY;
type Field = Exclude<keyof Draft, 'replyPeriod'>;
const REQUIRED: readonly Field[] = ['contractId', 'kind', 'subject', 'clause', 'servedOn'];

export function ServeDialog({
  projectId,
  contracts,
  onClose,
  onServed,
}: {
  readonly projectId: string;
  readonly contracts: NoticeList['contractChoices'];
  readonly onClose: () => void;
  readonly onServed: (id: string) => void;
}) {
  const { t } = useTranslation('commercial-terms');
  const serve = useServeNotice(useSignedInUser(), projectId);
  const [draft, setDraft] = useState<Draft>(() => ({
    ...EMPTY,
    contractId: contracts.length === 1 ? (contracts[0]?.id ?? '') : '',
  }));
  const [servedTo, setServedTo] = useState<readonly string[]>([]);
  const [isChecked, setChecked] = useState(false);
  const parties = contracts.find((contract) => contract.id === draft.contractId)?.parties ?? [];
  // Only the companies of the chosen contract count, whatever was ticked before it changed.
  const chosen = parties.map((party) => party.participantId).filter((id) => servedTo.includes(id));
  const problem = (field: Field) =>
    isChecked && draft[field].trim() === '' ? t('form.required') : undefined;
  const bind = (field: keyof Draft) => ({
    value: draft[field],
    onChange: (event: { target: { value: string } }) => {
      setDraft({ ...draft, [field]: event.target.value });
    },
  });

  const submit = () => {
    setChecked(true);
    if (chosen.length === 0 || REQUIRED.some((field) => draft[field].trim() === '')) return;
    serve.mutate(
      {
        contractId: draft.contractId,
        kind: draft.kind as NoticeKind,
        subject: draft.subject.trim(),
        clause: draft.clause.trim(),
        servedOn: draft.servedOn,
        servedTo: chosen,
        ...(draft.replyPeriod ? { replyPeriod: draft.replyPeriod as PeriodTermKey } : {}),
      },
      {
        onSuccess: (made) => {
          onClose();
          onServed(made.id);
        },
      },
    );
  };

  return (
    <FormDialog
      title={t('notices.new')}
      submitLabel={t('form.record')}
      onClose={onClose}
      isSaving={serve.isPending}
      error={serve.error}
      onSubmit={submit}
    >
      <p className="text-text-muted">{t('form.noAmounts')}</p>
      <Select
        label={t('field.contract')}
        required
        placeholder={t('form.choose')}
        error={problem('contractId')}
        options={contracts.map((contract) => ({
          value: contract.id,
          label: contract.title ? `${contract.reference}, ${contract.title}` : contract.reference,
        }))}
        {...bind('contractId')}
      />
      {parties.length > 0 && (
        <fieldset>
          <legend className="font-medium">{t('field.servedTo')}</legend>
          {parties.map((party) => (
            <label key={party.participantId} className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                className="size-5"
                checked={servedTo.includes(party.participantId)}
                onChange={(event) => {
                  setServedTo(
                    event.target.checked
                      ? [...servedTo, party.participantId]
                      : servedTo.filter((id) => id !== party.participantId),
                  );
                }}
              />
              <CompanyNames companies={[party]} />
            </label>
          ))}
          {isChecked && chosen.length === 0 && (
            <p role="alert" className="text-sm text-critical">
              {t('form.required')}
            </p>
          )}
        </fieldset>
      )}
      <Select
        label={t('field.kind')}
        required
        placeholder={t('form.choose')}
        error={problem('kind')}
        options={NOTICE_KINDS.map((value) => ({ value, label: t(`kind.${value}`) }))}
        {...bind('kind')}
      />
      <TextField
        label={t('field.subject')}
        required
        maxLength={NOTICE_SUBJECT_MAX}
        error={problem('subject')}
        {...bind('subject')}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          label={t('field.clause')}
          required
          maxLength={TERM_CLAUSE_MAX}
          error={problem('clause')}
          {...bind('clause')}
        />
        <TextField
          label={t('field.servedOn')}
          type="date"
          required
          error={problem('servedOn')}
          {...bind('servedOn')}
        />
      </div>
      <Select
        label={t('field.replyPeriod')}
        hint={t('form.noPeriodHint')}
        placeholder={t('form.noPeriod')}
        options={PERIOD_TERM_KEYS.map((value) => ({ value, label: t(`term.${value}`) }))}
        {...bind('replyPeriod')}
      />
    </FormDialog>
  );
}
