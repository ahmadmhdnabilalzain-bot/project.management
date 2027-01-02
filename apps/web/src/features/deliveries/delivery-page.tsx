import type { Delivery } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { CancelDialog } from './cancel-dialog';
import { CommandError } from './command-error';
import { DeliveryForm } from './delivery-form';
import { DisposeDialog } from './dispose-dialog';
import { FilesCard } from './files-card';
import { type LineAction, LineInspectionRow } from './line-inspection';
import { LinkInspectionDialog } from './link-inspection-dialog';
import { NameMaterialDialog } from './name-material-dialog';
import { isRefused, NoAccess } from './no-access';
import { STANDING_TONE, standingOf, useNames } from './names';
import { type Command, useDelivery, useDeliveryChoices, useDeliveryCommand } from './queries';
import { ReceiveDialog } from './receive-dialog';

export function DeliveryPage() {
  const { t } = useTranslation('deliveries');
  const projectId = useProjectId() ?? '';
  const { deliveryId = '' }: { deliveryId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const delivery = useDelivery(user, projectId, deliveryId);
  useDocumentTitle(delivery.data?.ref ?? t('title'));

  if (isRefused(delivery.error)) return <NoAccess />;
  if (delivery.error && !delivery.data) {
    return (
      <ErrorState
        title={t('oneLoadFailed')}
        error={delivery.error}
        onRetry={() => void delivery.refetch()}
        headingLevel={1}
      />
    );
  }
  if (!delivery.data) return <Skeleton />;
  return <Record projectId={projectId} delivery={delivery.data} />;
}

type Kind = 'edit' | 'receive' | 'cancel';
/** A dialog keeps the record it was opened on: a save is made at the version the person read. */
type Open =
  | { readonly kind: Kind | LineAction; readonly base: Delivery; readonly lineId: string }
  | undefined;

function Record({
  projectId,
  delivery,
}: {
  readonly projectId: string;
  readonly delivery: Delivery;
}) {
  const { t } = useTranslation('deliveries');
  const user = useSignedInUser();
  const format = useFormatters();
  const choices = useDeliveryChoices(user, projectId);
  const command = useDeliveryCommand(user, projectId, delivery.id);
  const [open, setOpen] = useState<Open>();
  const day = (value: string) => format.date(new Date(`${value}T00:00:00+04:00`));
  const workPackage = choices.data?.workPackages.find((node) => node.id === delivery.wbsNodeId);
  const { path } = useNames();

  const show = (kind: Kind | LineAction | undefined, lineId = '') => {
    command.reset();
    setOpen(kind === undefined ? undefined : { kind, base: delivery, lineId });
  };
  const run = (change: Command) => {
    if (open === undefined) return;
    command.mutate(
      { command: change, rowVersion: open.base.rowVersion },
      {
        onSuccess: () => {
          setOpen(undefined);
        },
      },
    );
  };
  const facts = [
    [t('holder'), delivery.holderName],
    [t('workPackage'), workPackage ? path(workPackage) : undefined],
    [t('expectedOn'), day(delivery.expectedOn)],
    [t('receivedOn'), delivery.receivedOn ? day(delivery.receivedOn) : undefined],
    [t('noteNo'), delivery.deliveryNoteNo],
    [t('poRef'), delivery.poRef],
    [t('cancel.reason'), delivery.cancelReason],
  ] as const;

  return (
    <>
      <PageHeader
        title={`${delivery.ref} · ${delivery.supplierName}`}
        breadcrumbs={[
          { label: t('title'), to: `/projects/${projectId}/deliveries` },
          { label: delivery.ref },
        ]}
        actions={
          delivery.canEdit && (
            <>
              <Button
                onClick={() => {
                  show('receive');
                }}
              >
                {t('receive.action')}
              </Button>
              <Button
                variant="secondary"
                disabled={!choices.data}
                onClick={() => {
                  show('edit');
                }}
              >
                {t('edit')}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  show('cancel');
                }}
              >
                {t('cancel.action')}
              </Button>
            </>
          )
        }
      />
      <div className="flex flex-col gap-4">
        <div>
          <Badge tone={STANDING_TONE[standingOf(delivery)]}>
            {t(`standing.${standingOf(delivery)}`)}
          </Badge>
        </div>
        <Card title={t('facts')}>
          <dl className="grid gap-3 sm:grid-cols-2">
            {facts.map(
              ([label, value]) =>
                value && (
                  <div key={label} className="min-w-0">
                    <dt className="text-sm text-text-muted">{label}</dt>
                    <dd className="wrap-anywhere">
                      <bdi>{value}</bdi>
                    </dd>
                  </div>
                ),
            )}
          </dl>
        </Card>
        <Lines delivery={delivery} onAct={show} />
        <FilesCard projectId={projectId} delivery={delivery} mayRecord={delivery.canEdit} />
      </div>
      {open?.kind === 'edit' && choices.data && (
        <DeliveryForm
          title={t('edit')}
          choices={choices.data}
          initial={open.base}
          isBusy={command.isPending}
          error={command.error}
          onClose={() => {
            show(undefined);
          }}
          onSave={(body) => {
            run({ kind: 'edit', body });
          }}
        />
      )}
      {open?.kind === 'receive' && (
        <ReceiveDialog
          delivery={open.base}
          isBusy={command.isPending}
          error={command.error}
          onClose={() => {
            show(undefined);
          }}
          onReceive={(body) => {
            run({ kind: 'receive', body });
          }}
        />
      )}
      {open?.kind === 'cancel' && (
        <CancelDialog
          isBusy={command.isPending}
          error={command.error}
          onClose={() => {
            show(undefined);
          }}
          onCancel={(reason) => {
            run({ kind: 'cancel', reason });
          }}
        />
      )}
      {open?.kind === 'name' && choices.data && (
        <NameMaterialDialog
          materials={choices.data.materialSubmittals}
          isBusy={command.isPending}
          error={command.error}
          onClose={() => {
            show(undefined);
          }}
          onName={(materialSubmittalId) => {
            run({ kind: 'name', lineId: open.lineId, materialSubmittalId });
          }}
        />
      )}
      {open?.kind === 'link' && (
        <LinkInspectionDialog
          delivery={open.base}
          lineId={open.lineId}
          isBusy={command.isPending}
          error={command.error}
          onClose={() => {
            show(undefined);
          }}
          onLink={(inspectionId) => {
            run({ kind: 'link', lineId: open.lineId, inspectionId });
          }}
        />
      )}
      {open?.kind === 'dispose' && (
        <DisposeDialog
          isBusy={command.isPending}
          error={command.error}
          onClose={() => {
            show(undefined);
          }}
          onDispose={(body) => {
            run({ kind: 'dispose', lineId: open.lineId, body });
          }}
        />
      )}
      {open === undefined && <CommandError error={command.error} />}
    </>
  );
}

function Lines({
  delivery,
  onAct,
}: {
  readonly delivery: Delivery;
  readonly onAct: (action: LineAction, lineId: string) => void;
}) {
  const { t } = useTranslation('deliveries');
  const { material } = useNames();
  return (
    <Card title={t('lines')}>
      <ul className="flex flex-col divide-y divide-divider">
        {delivery.lines.map((line) => (
          <li key={line.id} className="flex flex-col gap-1 py-2">
            <p className="break-words font-medium">
              <bdi>{line.description}</bdi>
            </p>
            <p className="text-sm">
              {t('quantityExpected', { quantity: line.expectedQty, unit: line.uom })}
              {line.receivedQty !== null &&
                ` · ${t('quantityReceived', { quantity: line.receivedQty, unit: line.uom })}`}
            </p>
            <p className="text-sm break-words text-text-muted">
              {line.material === null ? (
                t('noMaterial')
              ) : line.material.submittal === null ? (
                t('materialRestricted')
              ) : (
                <bdi>{material(line.material.submittal)}</bdi>
              )}
              {line.batchNo && (
                <>
                  {' · '}
                  <bdi>{t('batch', { number: line.batchNo })}</bdi>
                </>
              )}
            </p>
            {line.overDelivered && (
              <div>
                <Badge tone="warning">{t('overDelivered')}</Badge>
              </div>
            )}
            <LineInspectionRow
              line={line}
              mayAct={delivery.canInspect}
              onAct={(action) => {
                onAct(action, line.id);
              }}
            />
          </li>
        ))}
      </ul>
    </Card>
  );
}
