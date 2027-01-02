import type { DeliveryLine } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Badge, Button, type BadgeTone } from '../../components/ui';
import { useProjectId } from '../../shell/use-project-id';

const TONE: Readonly<Partial<Record<DeliveryLine['state'], BadgeTone>>> = {
  awaiting_inspection: 'info',
  accepted: 'success',
  inspected_unlinked: 'warning',
  quarantined: 'danger',
  returned: 'neutral',
  scrapped: 'neutral',
};

export type LineAction = 'name' | 'link' | 'dispose';

/** A line whose inspection is still open keeps what is being checked. */
const NAMEABLE: ReadonlySet<DeliveryLine['state']> = new Set([
  'received',
  'inspected_unlinked',
  'quarantined',
]);

/** Where a received line stands with its inspection, and what its company may do about it. */
export function LineInspectionRow({
  line,
  mayAct,
  onAct,
}: {
  readonly line: DeliveryLine;
  readonly mayAct: boolean;
  readonly onAct: (action: LineAction) => void;
}) {
  const { t } = useTranslation('deliveries');
  const projectId = useProjectId() ?? '';
  const { state, inspection } = line;
  // A cancelled inspection decides nothing, so another one may be linked.
  const mayLink =
    state === 'received' || state === 'quarantined' || inspection?.result === 'cancelled';
  const mayName = line.material === null && NAMEABLE.has(state);
  const tone = TONE[state];
  if (tone === undefined && !(mayAct && (mayLink || mayName))) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {tone && <Badge tone={tone}>{t(`lineState.${state}`)}</Badge>}
      {inspection && (
        <Link
          to="/projects/$projectId/quality/materials/$inspectionId"
          params={{ projectId, inspectionId: inspection.id }}
          className="text-sm underline"
        >
          <bdi>{inspection.ref ?? t('inspect.draft')}</bdi>
        </Link>
      )}
      {mayAct && mayName && (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            onAct('name');
          }}
        >
          {t('nameMaterial.action', { line: line.lineNo })}
        </Button>
      )}
      {mayAct && mayLink && (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            onAct('link');
          }}
        >
          {t('inspect.action', { line: line.lineNo })}
        </Button>
      )}
      {mayAct && state === 'quarantined' && (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            onAct('dispose');
          }}
        >
          {t('dispose.action', { line: line.lineNo })}
        </Button>
      )}
    </div>
  );
}
