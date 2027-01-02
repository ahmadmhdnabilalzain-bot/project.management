import type { WorkflowDelegations } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { uaeDateIn } from '../submittals/resubmission';
import { useHandOver } from './delegation-queries';

/** Who takes over and for which days; both days are counted, as the UAE counts them. */
export function HandOverDialog({
  projectId,
  colleagues,
  onClose,
}: {
  readonly projectId: string;
  readonly colleagues: WorkflowDelegations['colleagues'];
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('delegation');
  const user = useSignedInUser();
  const handOver = useHandOver(user, projectId);
  const form = useId();
  const today = uaeDateIn(0);
  const [delegate, setDelegate] = useState('');
  const [startsOn, setStartsOn] = useState(today);
  const [endsOn, setEndsOn] = useState('');
  const [isTried, setTried] = useState(false);
  const missing = {
    delegate: delegate === '',
    endsOn: endsOn === '' || endsOn < startsOn,
  };

  const send = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (missing.delegate || missing.endsOn || startsOn === '') return;
    handOver.mutate({ delegateUserId: delegate, startsOn, endsOn }, { onSuccess: onClose });
  };

  return (
    <Dialog
      isOpen
      title={t('handOver')}
      description={t('explain')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" form={form} isLoading={handOver.isPending}>
            {t('send')}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={send} className="flex flex-col gap-3">
        <Select
          label={t('colleague')}
          required
          placeholder={t('choose')}
          value={delegate}
          error={isTried && missing.delegate ? t('colleagueNeeded') : undefined}
          onChange={(event) => {
            setDelegate(event.target.value);
          }}
          options={colleagues.map((one) => ({ value: one.userId, label: one.name }))}
        />
        <TextField
          type="date"
          label={t('from')}
          required
          min={today}
          value={startsOn}
          onChange={(event) => {
            setStartsOn(event.target.value);
          }}
        />
        <TextField
          type="date"
          label={t('to')}
          required
          min={startsOn}
          value={endsOn}
          error={isTried && missing.endsOn ? t('toNeeded') : undefined}
          onChange={(event) => {
            setEndsOn(event.target.value);
          }}
        />
        {handOver.error && (
          <ErrorState title={t('failed')} error={handOver.error} headingLevel={3} />
        )}
      </form>
    </Dialog>
  );
}
