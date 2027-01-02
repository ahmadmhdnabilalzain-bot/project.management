import type { Delivery } from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Select, Skeleton } from '../../components/ui';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { CommandError } from './command-error';
import { useInspectionChoices } from './queries';

/** Which material inspection decides on this line. Only those of the same goods are offered. */
export function LinkInspectionDialog({
  delivery,
  lineId,
  isBusy,
  error,
  onClose,
  onLink,
}: {
  readonly delivery: Delivery;
  readonly lineId: string;
  readonly isBusy: boolean;
  readonly error: unknown;
  readonly onClose: () => void;
  readonly onLink: (inspectionId: string) => void;
}) {
  const { t } = useTranslation('deliveries');
  const form = useId();
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const choices = useInspectionChoices(user, projectId, delivery.id, lineId);
  const [chosen, setChosen] = useState('');
  const items = choices.data?.items ?? [];

  const save = (event: SyntheticEvent) => {
    event.preventDefault();
    if (chosen !== '') onLink(chosen);
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('inspect.title')}
      footer={(dismiss) => (
        <>
          <Button variant="secondary" onClick={dismiss}>
            {t('close')}
          </Button>
          <Button type="submit" form={form} disabled={isBusy || chosen === ''}>
            {t('inspect.confirm')}
          </Button>
        </>
      )}
    >
      <form id={form} onSubmit={save} className="flex flex-col gap-3" noValidate>
        <p className="text-sm text-text-muted">{t('inspect.hint')}</p>
        {choices.isPending && <Skeleton />}
        {choices.error && (
          <ErrorState
            title={t('inspect.loadFailed')}
            error={choices.error}
            onRetry={() => void choices.refetch()}
            headingLevel={3}
          />
        )}
        {choices.data && items.length === 0 && <p>{t('inspect.none')}</p>}
        {items.length > 0 && (
          <Select
            label={t('inspect.label')}
            placeholder={t('form.choose')}
            value={chosen}
            options={items.map((one) => ({
              value: one.id,
              label: `${one.ref ?? t('inspect.draft')} · ${t(`inspect.result.${one.result}`)}`,
            }))}
            onChange={(event) => {
              setChosen(event.target.value);
            }}
          />
        )}
      </form>
      <CommandError error={error} />
    </Dialog>
  );
}
