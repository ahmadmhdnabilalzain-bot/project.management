import type { HintCheckResponse } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, ErrorState, Skeleton } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useHintChecks, useSetHintCheck } from './settings-queries';

function CheckRow({
  check,
  mayEdit,
  isSaving,
  onSet,
}: {
  readonly check: HintCheckResponse;
  readonly mayEdit: boolean;
  readonly isSaving: boolean;
  readonly onSet: (state: HintCheckResponse['state']) => void;
}) {
  const { t, i18n } = useTranslation('hints');
  const isArabic = i18n.resolvedLanguage === 'ar';
  const title = isArabic ? check.titleAr : check.title;
  const isOn = check.state === 'on';
  const actions = [
    isOn
      ? ({ state: 'suppressed', label: t('settings.turnOff') } as const)
      : ({ state: 'on', label: t('settings.turnOn') } as const),
    ...(check.state === 'killed' ? [] : [{ state: 'killed', label: t('checks.kill') } as const]),
  ];
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 border-t border-divider py-3 first:border-t-0">
      <span className="flex min-w-0 flex-col gap-1">
        <span className="text-sm">{title}</span>
        <span className="flex flex-wrap items-center gap-2 text-sm text-text-muted">
          <Badge tone={isOn ? 'success' : 'neutral'}>
            {t(isOn ? 'settings.on' : 'settings.off')}
          </Badge>
          {check.state === 'killed' && t('checks.killed')}
          {check.state === 'suppressed' && check.reason === 'auto_feedback' && t('checks.auto')}
        </span>
      </span>
      {mayEdit && (
        <span className="flex flex-wrap gap-2">
          {actions.map(({ state, label }) => (
            <Button
              key={state}
              size="sm"
              variant="secondary"
              aria-label={`${label}: ${title}`}
              isLoading={isSaving}
              onClick={() => {
                onSet(state);
              }}
            >
              {label}
            </Button>
          ))}
        </span>
      )}
    </li>
  );
}

/** Each check: on, switched off (by a person or by the verdicts), or stopped with its hints hidden. */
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
            onSet={(state) => {
              save.mutate({ checkId: check.checkId, state });
            }}
          />
        ))}
      </ul>
      {save.error && <ErrorState title={t('failed')} error={save.error} headingLevel={3} />}
    </Card>
  );
}
