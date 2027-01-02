import type { EmergencyPlanView } from '@pm/contracts';
import type { Asked } from './asked';
import type { SavingProps } from './dialog-frame';
import { LineDialog } from './line-dialog';
import type { TreeChange } from './queries';
import { ServiceDialog } from './service-dialog';
import { RetireDialog, SiteDialog } from './short-dialogs';

interface Props extends SavingProps {
  readonly asked: Asked;
  readonly view: EmergencyPlanView;
  readonly isArabic: boolean;
  readonly onSave: (change: TreeChange) => void;
}

/** The one dialog the page has open, by what was asked for. */
export function TreeDialog({ asked, view, isArabic, onSave, ...saving }: Props) {
  switch (asked.kind) {
    case 'line':
      return (
        <LineDialog
          key={asked.entry?.rowVersion}
          emergencyKind={asked.emergencyKind}
          entry={asked.entry}
          view={view}
          isArabic={isArabic}
          onSave={onSave}
          {...saving}
        />
      );
    case 'service':
      return (
        <ServiceDialog
          key={asked.service?.rowVersion}
          service={asked.service}
          onSave={onSave}
          {...saving}
        />
      );
    case 'site':
      return (
        <SiteDialog key={asked.plan.rowVersion} plan={asked.plan} onSave={onSave} {...saving} />
      );
    case 'retireLine':
      return (
        <RetireDialog
          onRetire={(reason) => {
            onSave({ kind: 'retireLine', entryId: asked.entryId, reason });
          }}
          {...saving}
        />
      );
    case 'retireService':
      return (
        <RetireDialog
          onRetire={(reason) => {
            onSave({ kind: 'retireService', contactId: asked.contactId, reason });
          }}
          {...saving}
        />
      );
  }
}
