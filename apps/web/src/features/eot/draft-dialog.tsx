import {
  BLOCKER_CAUSE_CLASSES,
  EARLY_WARNING_RECIPIENTS,
  EOT_NEUTRAL_CAUSES,
  type EotClaimDetail,
} from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from '../contracts/command-error';
import { useContractRegister } from '../contracts/contract-queries';
import {
  claimBody,
  draftErrors,
  draftValues,
  noticeBody,
  type DraftErrors,
  type DraftValues,
} from './draft-form';
import './locale-types';
import { useSaveClaim } from './queries';

type TextKey =
  | 'contractId'
  | 'titleEn'
  | 'titleAr'
  | 'daysClaimed'
  | 'entitlement'
  | 'climatic'
  | 'noticeServedOn'
  | 'noticeClause';

/** A new claim, or a change to one that is still the contractor's. Mounted while open. */
export function DraftDialog({
  projectId,
  claim,
  onClose,
  onSaved,
}: {
  readonly projectId: string;
  readonly claim?: EotClaimDetail;
  readonly onClose: () => void;
  readonly onSaved?: (saved: EotClaimDetail) => void;
}) {
  const { t } = useTranslation('eot');
  const user = useSignedInUser();
  const form = useId();
  const costId = useId();
  const register = useContractRegister(user, projectId);
  const save = useSaveClaim(user, projectId);
  // The version this form started from: a change made meanwhile is refused, not overwritten.
  const [base] = useState(claim);
  const [values, setValues] = useState(() => draftValues(claim));
  const [errors, setErrors] = useState<DraftErrors>({});
  const set = (field: TextKey) => (event: { target: { value: string } }) => {
    setValues({ ...values, [field]: event.target.value });
  };
  /** A select's value, taken only when it is one of the known ones. */
  const pick =
    <Field extends 'causeParty' | 'neutralCause' | 'noticeServedTo'>(
      field: Field,
      known: readonly DraftValues[Field][],
    ) =>
    (event: { target: { value: string } }) => {
      setValues({ ...values, [field]: known.find((value) => value === event.target.value) ?? '' });
    };
  const error = (field: keyof DraftErrors) => {
    const found = errors[field];
    return found === undefined ? undefined : t(`formError.${found}`);
  };
  const contracts = (register.contracts ?? []).filter((contract) => contract.kind === 'main');
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    const found = draftErrors(values, !base);
    setErrors(found);
    const { causeParty } = values;
    if (Object.keys(found).length > 0 || causeParty === '') return;
    const body = claimBody(values, causeParty);
    const done = {
      onSuccess: (saved: EotClaimDetail) => {
        onClose();
        onSaved?.(saved);
      },
    };
    if (base) {
      save.mutate({ claim: base, body: { ...body, ...noticeBody(values) } }, done);
      return;
    }
    save.mutate(
      { claim: undefined, body: { ...body, contractId: values.contractId, variationLinks: [] } },
      done,
    );
  };

  return (
    <Dialog
      isOpen
      title={t(claim ? 'action.edit' : 'new')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={save.isPending}>
            {t('save')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {save.error && <CommandError error={save.error} />}
        {register.error && <CommandError error={register.error} />}
        {!base && (
          <Select
            label={t('field.contract')}
            required
            placeholder={t('field.choose')}
            options={contracts.map((contract) => ({
              value: contract.id,
              label: contract.reference,
            }))}
            value={values.contractId}
            error={error('contractId')}
            onChange={set('contractId')}
          />
        )}
        <TextField
          label={t('field.titleEn')}
          dir="ltr"
          maxLength={200}
          value={values.titleEn}
          error={error('titleEn')}
          onChange={set('titleEn')}
        />
        <TextField
          label={t('field.titleAr')}
          dir="rtl"
          maxLength={200}
          value={values.titleAr}
          onChange={set('titleAr')}
        />
        <Select
          label={t('column.cause')}
          required
          placeholder={t('field.choose')}
          options={BLOCKER_CAUSE_CLASSES.map((cause) => ({
            value: cause,
            label: t(`cause.${cause}`),
          }))}
          value={values.causeParty}
          error={error('causeParty')}
          onChange={pick('causeParty', BLOCKER_CAUSE_CLASSES)}
        />
        {values.causeParty === 'neutral' && (
          <Select
            label={t('field.neutralCause')}
            required
            placeholder={t('field.choose')}
            options={EOT_NEUTRAL_CAUSES.map((cause) => ({
              value: cause,
              label: t(`neutral.${cause}`),
            }))}
            value={values.neutralCause}
            error={error('neutralCause')}
            onChange={pick('neutralCause', EOT_NEUTRAL_CAUSES)}
          />
        )}
        <TextField
          label={t('field.daysClaimed')}
          dir="ltr"
          inputMode="numeric"
          maxLength={5}
          value={values.daysClaimed}
          error={error('daysClaimed')}
          onChange={set('daysClaimed')}
        />
        <TextField
          label={t('field.entitlement')}
          maxLength={100}
          value={values.entitlement}
          onChange={set('entitlement')}
        />
        <TextField
          label={t('field.climatic')}
          maxLength={100}
          value={values.climatic}
          onChange={set('climatic')}
        />
        <label htmlFor={costId} className="flex min-h-11 items-center gap-2">
          <input
            id={costId}
            type="checkbox"
            className="size-5 accent-accent"
            checked={values.hasCost}
            onChange={(event) => {
              setValues({ ...values, hasCost: event.target.checked });
            }}
          />
          {t('field.hasCost')}
        </label>
        {base && (
          <>
            <TextField
              label={t('field.noticeOn')}
              type="date"
              value={values.noticeServedOn}
              error={error('noticeServedOn')}
              onChange={set('noticeServedOn')}
            />
            <Select
              label={t('field.noticeTo')}
              placeholder={t('field.choose')}
              options={EARLY_WARNING_RECIPIENTS.map((recipient) => ({
                value: recipient,
                label: t(`recipient.${recipient}`),
              }))}
              value={values.noticeServedTo}
              onChange={pick('noticeServedTo', EARLY_WARNING_RECIPIENTS)}
            />
            <TextField
              label={t('field.noticeClause')}
              maxLength={100}
              value={values.noticeClause}
              onChange={set('noticeClause')}
            />
          </>
        )}
      </form>
    </Dialog>
  );
}
