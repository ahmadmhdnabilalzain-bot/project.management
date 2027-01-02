import { EARLY_WARNING_RECIPIENTS, type VariationDetail } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Select, TextField, type ButtonVariant } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { CommandError, isOvertaken } from '../contracts/command-error';
import { DraftDialog } from './draft-dialog';
import './locale-types';
import { useVariationCommand, type VariationCommand } from './queries';

/** The order the buttons stand in, and how much each stands out. */
const BUTTONS: readonly (readonly [VariationDetail['actions'][number], ButtonVariant])[] = [
  ['submit', 'primary'],
  ['edit', 'secondary'],
  ['serve_early_warning', 'secondary'],
  ['recall', 'secondary'],
  ['withdraw', 'danger'],
];

/** What the server says the caller may do now. The screen offers these and guesses nothing. */
export function VariationActions({
  projectId,
  variation,
}: {
  readonly projectId: string;
  readonly variation: VariationDetail;
}) {
  const { t } = useTranslation('variations');
  // The record as it was when the person was asked, so that trying again sends the same version.
  const [asking, setAsking] = useState<{
    command: VariationCommand;
    variation: VariationDetail;
  }>();
  const [isEditing, setEditing] = useState(false);
  return (
    <>
      {BUTTONS.filter(([action]) => variation.actions.includes(action)).map(([action, variant]) => (
        <Button
          key={action}
          variant={variant}
          onClick={() => {
            if (action === 'edit') setEditing(true);
            else setAsking({ command: action, variation });
          }}
        >
          {t(`action.${action}`)}
        </Button>
      ))}
      {asking && (
        <CommandDialog
          projectId={projectId}
          {...asking}
          onClose={() => {
            setAsking(undefined);
          }}
        />
      )}
      {isEditing && (
        <DraftDialog
          projectId={projectId}
          variation={variation}
          onClose={() => {
            setEditing(false);
          }}
        />
      )}
    </>
  );
}

function CommandDialog({
  projectId,
  command,
  variation,
  onClose,
}: {
  readonly projectId: string;
  readonly command: VariationCommand;
  readonly variation: VariationDetail;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('variations');
  const user = useSignedInUser();
  const send = useVariationCommand(user, projectId);
  const form = useId();
  const [awarenessDate, setAware] = useState('');
  const [servedOn, setServed] = useState('');
  const [servedTo, setTo] = useState<(typeof EARLY_WARNING_RECIPIENTS)[number]>('both');
  const [isTried, setTried] = useState(false);
  const isWarning = command === 'serve_early_warning';
  const dateError = (value: string) => (isTried && value === '' ? t('formError.date') : undefined);

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setTried(true);
    if (isWarning && (awarenessDate === '' || servedOn === '')) return;
    send.mutate(
      { command, variation, body: isWarning ? { awarenessDate, servedOn, servedTo } : {} },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog
      isOpen
      title={t(`action.${command}`)}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            type="submit"
            form={form}
            variant={command === 'withdraw' ? 'danger' : 'primary'}
            isLoading={send.isPending}
            disabled={send.error !== null && isOvertaken(send.error)}
          >
            {t(`action.${command}`)}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {send.error && <CommandError error={send.error} />}
        <p>{t(`confirm.${command}`)}</p>
        {isWarning && (
          <>
            <TextField
              label={t('aware')}
              type="date"
              required
              value={awarenessDate}
              error={dateError(awarenessDate)}
              onChange={(event) => {
                setAware(event.target.value);
              }}
            />
            <TextField
              label={t('served')}
              type="date"
              required
              value={servedOn}
              error={dateError(servedOn)}
              onChange={(event) => {
                setServed(event.target.value);
              }}
            />
            <Select
              label={t('servedTo')}
              options={EARLY_WARNING_RECIPIENTS.map((to) => ({
                value: to,
                label: t(`recipient.${to}`),
              }))}
              value={servedTo}
              onChange={(event) => {
                setTo(EARLY_WARNING_RECIPIENTS.find((to) => to === event.target.value) ?? 'both');
              }}
            />
          </>
        )}
      </form>
    </Dialog>
  );
}
