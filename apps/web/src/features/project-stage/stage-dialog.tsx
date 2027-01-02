import { PROJECT_STAGE_VALUES, STAGE_REASON_MAX_LENGTH, type StageView } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Select, TextArea } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useOpenStage } from './stage-queries';

/** The question before the step: which stage, why, and that it cannot be done twice. */
export function StageDialog({
  projectId,
  from,
  onClose,
}: {
  readonly projectId: string;
  readonly from: StageView['stage'];
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('project-stage');
  const form = useId();
  const open = useOpenStage(useSignedInUser(), projectId);
  const [chosen, setChosen] = useState('');
  const [reason, setReason] = useState('');
  const [isAsked, setAsked] = useState(false);
  const later = PROJECT_STAGE_VALUES.slice(PROJECT_STAGE_VALUES.indexOf(from) + 1).filter(
    (one) => one !== 'appointment',
  );
  const to = later.find((one) => one === chosen);
  // Every stage between here and there opens, not the last one alone.
  const opened = to === undefined ? [] : later.slice(0, later.indexOf(to) + 1);

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setAsked(true);
    if (to === undefined || reason.trim() === '' || open.isPending) return;
    // No record is picked on this screen: the move is recorded against the project itself, and
    // the reason, with the person who gave it, is what justifies it.
    open.mutate(
      { stage: to, reason: reason.trim(), evidence: { kind: 'project', id: projectId } },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog
      isOpen
      title={t('move')}
      description={t('once')}
      onClose={onClose}
      isDismissible={!open.isPending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={open.isPending}>
            {t('cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={open.isPending}>
            {t('confirm')}
          </Button>
        </>
      }
    >
      <form id={form} onSubmit={submit} noValidate className="flex flex-col gap-4">
        {open.error !== null && (
          <ErrorState title={t('failed')} error={open.error} headingLevel={3} />
        )}
        <Select
          label={t('to')}
          value={to ?? ''}
          required
          placeholder={t('choose')}
          options={later.map((one) => ({ value: one, label: t(`name.${one}`) }))}
          error={isAsked && to === undefined ? t('missingStage') : undefined}
          onChange={(event) => {
            setChosen(event.target.value);
          }}
        />
        {opened.length > 0 && (
          <ul className="flex list-disc flex-col gap-1 ps-5 text-sm">
            {opened.map((one) => (
              <li key={one}>{t(`opens.${one}`)}</li>
            ))}
          </ul>
        )}
        <TextArea
          label={t('reason')}
          value={reason}
          required
          dir="auto"
          maxLength={STAGE_REASON_MAX_LENGTH}
          error={isAsked && reason.trim() === '' ? t('missingReason') : undefined}
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
      </form>
    </Dialog>
  );
}
