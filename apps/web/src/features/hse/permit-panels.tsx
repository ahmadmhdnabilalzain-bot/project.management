import type { PermitDetail } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, Card } from '../../components/ui';
import { useSlotTime } from '../quality/slot-time';
import { PERMIT_PATH, STATUS_TONE } from './permit-names';
import { Link } from '@tanstack/react-router';

interface Panel {
  readonly permit: PermitDetail;
}

/** Why the work is stopped, or why the request came back. */
export function Reasons({ permit }: Panel) {
  const { t } = useTranslation('hse');
  const reasons = [
    ['permit.stoppedBecause', permit.suspendedReason],
    ['permit.returnedBecause', permit.rejectedReason],
  ] as const;
  return reasons.map(
    ([label, reason]) =>
      reason !== null && (
        <p key={label} className="mb-4 border-s-4 border-card-line ps-3">
          <span className="font-medium">{t(label)}</span> <bdi>{reason}</bdi>
        </p>
      ),
  );
}

/** What the checks said the last time they ran. */
export function Checks({ permit }: Panel) {
  const { t } = useTranslation('hse');
  if (permit.checks.length === 0) return null;
  return (
    <Card title={t('permit.checksTitle')}>
      <ul>
        {permit.checks.map((check) => (
          <li
            key={check.key}
            className="flex flex-wrap items-center justify-between gap-2 border-b border-divider py-2 last:border-b-0"
          >
            <span>
              {t(`permit.check.${check.key}`)}
              {!check.passed && (
                <span className="block text-sm text-text-muted">
                  {t(`permit.detail.${check.detail}`)}
                </span>
              )}
            </span>
            <Badge tone={check.passed ? 'success' : 'danger'}>
              {t(check.passed ? 'permit.passed' : 'permit.notPassed')}
            </Badge>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Work in the same place at the same time that does not go with this one. */
export function Conflicts({ permit, projectId }: Panel & { readonly projectId: string }) {
  const { t } = useTranslation('hse');
  if (permit.conflicts.length === 0) return null;
  return (
    <Card title={t('permit.conflictsTitle')}>
      <ul>
        {permit.conflicts.map((conflict) => (
          <li key={conflict.permitId} className="flex flex-wrap items-center gap-2 py-1">
            <Link
              to={PERMIT_PATH}
              params={{ projectId, permitId: conflict.permitId }}
              className="inline-flex min-h-11 items-center text-accent-text underline"
            >
              <bdi>{conflict.ref}</bdi>
            </Link>
            <span>{t(`permit.kind.${conflict.type}`)}</span>
            {conflict.acknowledged && <Badge tone="neutral">{t('permit.accepted')}</Badge>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function History({ permit }: Panel) {
  const { t } = useTranslation('hse');
  const slotTime = useSlotTime();
  if (permit.history.length === 0) return null;
  return (
    <Card title={t('permit.historyTitle')}>
      <ol className="flex flex-col gap-2">
        {permit.history.map((line) => (
          <li key={`${line.to}-${line.at}`} className="flex flex-wrap items-center gap-2">
            <Badge tone={STATUS_TONE[line.to]}>{t(`permit.state.${line.to}`)}</Badge>
            <span className="text-sm text-text-muted">{slotTime(line.at)}</span>
          </li>
        ))}
      </ol>
    </Card>
  );
}
