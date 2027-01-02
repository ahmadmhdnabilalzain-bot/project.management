import type { HintCheckResponse } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, ErrorState, Skeleton } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useHintChecks, useSetHintCheck } from './settings-queries';

function CheckRow({
  check,
  mayEdit,
  isSaving,
  onToggle,
}: {
  readonly check: HintCheckResponse;
  readonly mayEdit: boolean;
  readonly isSaving: boolean;
  readonly onToggle: () => void;
}) {
  const { t } = useTranslation('hints');
  const isOn = check.state === 'on' && !check.stopped;
  const action = t(check.state === 'on' ? 'settings.turnOff' : 'settings.turnOn');
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 border-t border-divider py-3 first:border-t-0">
      <span className="flex min-w-0 flex-col gap-1">
        {/* The catalogue is written in English only. */}
        <span lang="en" dir="ltr" className="text-sm">
          {check.title}
        </span>
        <span className="flex flex-wrap items-center gap-2 text-sm text-text-muted">
          <Badge tone={isOn ? 'success' : 'neutral'}>
            {t(isOn ? 'settings.on' : 'settings.off')}
          </Badge>
          {check.stopped && t('checks.stopped')}
          {check.state === 'suppressed' && check.reason === 'auto_feedback' && t('checks.auto')}
        </span>
      </span>
      {mayEdit && !check.stopped && (
        <Button
          size="sm"
          variant="secondary"
          aria-label={`${action}: ${check.title}`}
          isLoading={isSaving}
          onClick={onToggle}
        >
          {action}
        </Button>
      )}
    </li>
  );
}

/** Each check: on, or switched off by the administrator or by the installation's own verdicts. */
export function ChecksCard({ mayEdit }: { readonly mayEdit: boolean }) {
  const { t } = useTranslation('hints');
  const user = useSignedInUser();
  const checks = useHintChecks(user);
  const save = useSetHintCheck(user);

  return (
    <Card title={t('checks.title')}>
      <p className="mb-2 max-w-prose text-sm text-text-muted">{t('checks.rule')}</p>
      {checks.error && checks.data === undefined && (
        <ErrorState
          title={t('failed')}
          error={checks.error}
          headingLevel={3}
          onRetry={() => void checks.refetch()}
        />
      )}
      {checks.data === undefined && !checks.error && <Skeleton className="h-24" />}
      <ul>
        {checks.data?.map((check) => (
          <CheckRow
            key={check.checkId}
            check={check}
            mayEdit={mayEdit}
            isSaving={save.isPending && save.variables.checkId === check.checkId}
            onToggle={() => {
              save.mutate({
                checkId: check.checkId,
                state: check.state === 'on' ? 'suppressed' : 'on',
              });
            }}
          />
        ))}
      </ul>
      {save.error && <ErrorState title={t('failed')} error={save.error} headingLevel={3} />}
    </Card>
  );
}
