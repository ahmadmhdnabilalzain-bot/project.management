import type { CreateRisk, RiskDetail, RiskList } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TextArea } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { Checkbox } from './checkbox';
import { useCompanyName } from './company-name';
import { FormDialog } from './form-dialog';
import { useCloseRisk, useCreateRisk, useShareRisk, useUpdateRisk } from './queries';
import { readRisk, riskDraft, RiskFields } from './risk-form';

interface DialogProps {
  readonly projectId: string;
  readonly onClose: () => void;
}

function useRiskForm(risk: RiskDetail | undefined, send: (body: CreateRisk) => void) {
  const [draft, setDraft] = useState(() => riskDraft(risk));
  const [isChecked, setChecked] = useState(false);
  const submit = () => {
    setChecked(true);
    const body = readRisk(draft);
    if (body) send(body);
  };
  return { draft, setDraft, isChecked, submit };
}

export function CreateRiskDialog({
  projectId,
  onClose,
  onCreated,
}: DialogProps & { readonly onCreated: (risk: RiskDetail) => void }) {
  const { t } = useTranslation('risks');
  const create = useCreateRisk(useSignedInUser(), projectId);
  const form = useRiskForm(undefined, (body) => {
    create.mutate(body, {
      onSuccess: (risk) => {
        onClose();
        onCreated(risk);
      },
    });
  });
  return (
    <FormDialog
      title={t('new')}
      submitLabel={t('form.create')}
      onClose={onClose}
      isSaving={create.isPending}
      error={create.error}
      onSubmit={form.submit}
    >
      <p className="text-text-muted">{t('form.private')}</p>
      <RiskFields draft={form.draft} isChecked={form.isChecked} onChange={form.setDraft} />
    </FormDialog>
  );
}

export function EditRiskDialog({
  projectId,
  risk,
  onClose,
}: DialogProps & { readonly risk: RiskDetail }) {
  const { t } = useTranslation('risks');
  const update = useUpdateRisk(useSignedInUser(), projectId, risk.id);
  // The version this form started from: a change made meanwhile is not overwritten.
  const [base] = useState(risk);
  const form = useRiskForm(base, (body) => {
    update.mutate({ body, ifMatch: base.rowVersion }, { onSuccess: onClose });
  });
  return (
    <FormDialog
      title={t('detail.edit')}
      submitLabel={t('form.save')}
      onClose={onClose}
      isSaving={update.isPending}
      error={update.error}
      onSubmit={form.submit}
    >
      <RiskFields draft={form.draft} isChecked={form.isChecked} onChange={form.setDraft} />
    </FormDialog>
  );
}

export function CloseRiskDialog({
  projectId,
  risk,
  onClose,
}: DialogProps & { readonly risk: RiskDetail }) {
  const { t } = useTranslation('risks');
  const close = useCloseRisk(useSignedInUser(), projectId, risk.id);
  const [ifMatch] = useState(risk.rowVersion);
  const [note, setNote] = useState('');
  const [isChecked, setChecked] = useState(false);
  return (
    <FormDialog
      title={t('detail.close')}
      submitLabel={t('detail.close')}
      onClose={onClose}
      isSaving={close.isPending}
      error={close.error}
      onSubmit={() => {
        setChecked(true);
        if (note.trim() === '') return;
        close.mutate({ note: note.trim(), ifMatch }, { onSuccess: onClose });
      }}
    >
      <TextArea
        label={t('field.closeNote')}
        hint={t('form.noAmounts')}
        required
        maxLength={2000}
        value={note}
        error={isChecked && note.trim() === '' ? t('form.required') : undefined}
        onChange={(event) => {
          setNote(event.target.value);
        }}
      />
    </FormDialog>
  );
}

export function ShareRiskDialog({
  projectId,
  risk,
  companies,
  onClose,
}: DialogProps & {
  readonly risk: RiskDetail;
  readonly companies: RiskList['shareableCompanies'];
}) {
  const { t } = useTranslation('risks');
  const companyName = useCompanyName();
  const share = useShareRisk(useSignedInUser(), projectId, risk.id);
  const [chosen, setChosen] = useState(
    () => new Set(risk.sharedWith.map((company) => company.organisationId)),
  );
  // A company that has since left is still listed, so that it can be taken away.
  const all = [
    ...new Map(
      [...companies, ...risk.sharedWith].map((company) => [company.organisationId, company]),
    ).values(),
  ];
  return (
    <FormDialog
      title={t('share.title')}
      submitLabel={t('form.save')}
      onClose={onClose}
      isSaving={share.isPending}
      error={share.error}
      onSubmit={() => {
        share.mutate([...chosen], { onSuccess: onClose });
      }}
    >
      <p className="text-text-muted">{t('share.hint')}</p>
      {all.length === 0 && <p>{t('share.noCompanies')}</p>}
      <fieldset>
        <legend className="sr-only">{t('share.title')}</legend>
        {all.map((company) => (
          <Checkbox
            key={company.organisationId}
            label={<bdi>{companyName(company)}</bdi>}
            isChecked={chosen.has(company.organisationId)}
            onChange={(isChecked) => {
              setChosen((current) => {
                const next = new Set(current);
                if (isChecked) next.add(company.organisationId);
                else next.delete(company.organisationId);
                return next;
              });
            }}
          />
        ))}
      </fieldset>
    </FormDialog>
  );
}
