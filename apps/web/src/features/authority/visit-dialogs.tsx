import type { AuthorityVisitDetail } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import type { SelectOption } from '../../components/ui';
import { atSite } from '../quality/names';
import type { AuthorityMutation } from './commands';
import { FormDialog } from './form-dialog';

export interface VisitDialogProps {
  readonly visit: AuthorityVisitDetail;
  readonly command: AuthorityMutation;
  readonly onClose: () => void;
}

/** The authority gives an exact time or a period: one of the two is recorded. */
export function ScheduleDialog({ visit, command, onClose }: VisitDialogProps) {
  const { t } = useTranslation('authority');
  return (
    <FormDialog
      title={t('visit.schedule')}
      fields={[
        {
          name: 'how',
          label: t('visit.when'),
          type: 'select',
          initial: 'exact',
          options: [
            { value: 'exact', label: t('visit.exact') },
            { value: 'window', label: t('visit.window') },
          ],
        },
        { name: 'day', label: t('visit.day'), type: 'date', isShown: (v) => v['how'] === 'exact' },
        {
          name: 'time',
          label: t('visit.time'),
          type: 'time',
          isShown: (v) => v['how'] === 'exact',
        },
        {
          name: 'from',
          label: t('visit.from'),
          type: 'date',
          isShown: (v) => v['how'] === 'window',
        },
        { name: 'to', label: t('visit.to'), type: 'date', isShown: (v) => v['how'] === 'window' },
      ]}
      isBusy={command.isPending}
      error={command.error}
      onClose={onClose}
      onSave={({ day, time, from, to }) => {
        command.mutate(
          {
            kind: 'schedule',
            inspectionId: visit.id,
            version: visit.rowVersion,
            body:
              day && time
                ? { scheduledStart: atSite(day, time) }
                : { windowStart: from, windowEnd: to },
          },
          { onSuccess: onClose },
        );
      }}
    />
  );
}

export function CancelDialog({ visit, command, onClose }: VisitDialogProps) {
  const { t } = useTranslation('authority');
  return (
    <FormDialog
      title={t('visit.cancel')}
      submitLabel={t('visit.cancel')}
      fields={[{ name: 'reason', label: t('reason'), type: 'area' }]}
      isBusy={command.isPending}
      error={command.error}
      onClose={onClose}
      onSave={({ reason = '' }) => {
        command.mutate(
          { kind: 'cancel', inspectionId: visit.id, version: visit.rowVersion, reason },
          { onSuccess: onClose },
        );
      }}
    />
  );
}

/** The host has left the project: another main contractor takes the visits and comments over. */
export function TakeOverDialog({
  visit,
  command,
  companies,
  onClose,
}: VisitDialogProps & { readonly companies: readonly SelectOption[] }) {
  const { t } = useTranslation('authority');
  return (
    <FormDialog
      title={t('visit.takeOver')}
      fields={[
        {
          name: 'orgId',
          label: t('visit.newHost'),
          hint: t('visit.takeOverHint'),
          type: 'select',
          options: companies,
        },
      ]}
      isBusy={command.isPending}
      error={command.error}
      onClose={onClose}
      onSave={({ orgId = '' }) => {
        command.mutate({ kind: 'takeOver', inspectionId: visit.id, orgId }, { onSuccess: onClose });
      }}
    />
  );
}
