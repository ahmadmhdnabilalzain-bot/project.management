import {
  reopenCloseoutItemRoute,
  requestCloseoutDueDateRoute,
  requestCloseoutWaiverRoute,
  setCloseoutApplicabilityRoute,
  updateCloseoutItemRoute,
  type CloseoutAction,
  type CloseoutItemDetail,
} from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { useCommand, type Send } from './commands';
import { ReasonDialog, type Asked } from './reason-dialog';
import { SubmitDialog } from './submit-dialog';

/** Attaching is part of submitting; every other action the server offers has its own button. */
type Offered = Exclude<CloseoutAction, 'attach'>;

const send = (
  action: Exclude<Offered, 'submit'>,
  projectId: string,
  item: CloseoutItemDetail,
  { text, day }: Asked,
): Send => {
  const params = { projectId, itemId: item.id };
  const once = (key: (what: readonly unknown[]) => string, what: unknown) =>
    key([action, item.id, item.rowVersion, what]);
  return async (client, key) => {
    switch (action) {
      case 'edit':
        return client.call(updateCloseoutItemRoute, {
          params,
          body: { dueOn: day === '' ? null : day },
          ifMatch: item.rowVersion,
          idempotencyKey: once(key, day),
        });
      case 'set_not_applicable':
        return client.call(setCloseoutApplicabilityRoute, {
          params,
          body: { applies: false, reason: text },
          ifMatch: item.rowVersion,
          idempotencyKey: once(key, text),
        });
      case 'restore':
        return client.call(setCloseoutApplicabilityRoute, {
          params,
          body: { applies: true },
          ifMatch: item.rowVersion,
          idempotencyKey: once(key, null),
        });
      case 'request_waiver':
        return client.call(requestCloseoutWaiverRoute, {
          params,
          body: { reason: text },
          idempotencyKey: once(key, text),
        });
      case 'request_due_date':
        return client.call(requestCloseoutDueDateRoute, {
          params,
          body: { dueOn: day, reason: text },
          idempotencyKey: once(key, [day, text]),
        });
      case 'reopen':
        return client.call(reopenCloseoutItemRoute, {
          params,
          body: { reason: text },
          idempotencyKey: once(key, text),
        });
    }
  };
};

export function ItemActions({
  projectId,
  item,
}: {
  readonly projectId: string;
  readonly item: CloseoutItemDetail;
}) {
  const { t } = useTranslation('handover');
  const command = useCommand(projectId);
  const [open, setOpen] = useState<Offered>();
  const offered = item.actions.filter((action): action is Offered => action !== 'attach');
  if (offered.length === 0) return null;
  const close = () => {
    setOpen(undefined);
  };
  return (
    <div className="flex flex-wrap gap-2">
      {offered.map((action) => (
        <Button
          key={action}
          variant={action === 'submit' ? 'primary' : 'secondary'}
          onClick={() => {
            command.reset();
            setOpen(action);
          }}
        >
          {t(`action.${action}`)}
        </Button>
      ))}
      {open === 'submit' && <SubmitDialog projectId={projectId} item={item} onClose={close} />}
      {open !== undefined && open !== 'submit' && (
        <ReasonDialog
          title={t(`action.${open}`)}
          description={t(`actionHint.${open}`)}
          confirm={t(`action.${open}`)}
          withText={open !== 'edit' && open !== 'restore'}
          {...(open === 'edit' || open === 'request_due_date'
            ? { dayLabel: t(open === 'edit' ? 'field.dueOn' : 'newDueDate') }
            : {})}
          initial={{ day: open === 'edit' ? (item.dueOn ?? '') : '' }}
          isSending={command.isPending}
          error={command.error}
          onClose={close}
          onSend={(asked) => {
            command.mutate(send(open, projectId, item, asked), { onSuccess: close });
          }}
        />
      )}
    </div>
  );
}
