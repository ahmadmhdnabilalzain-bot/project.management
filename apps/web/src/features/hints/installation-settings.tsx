import type { AssistantSettingsResponse } from '@pm/contracts';
import { useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card, ErrorState, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useSaveHintSettings } from './settings-queries';

const MICRO = 1_000_000;

/** The installation's switch: the statement, the month's budget, and on or off. */
export function InstallationSettings({
  settings,
  mayEdit,
}: {
  readonly settings: AssistantSettingsResponse;
  readonly mayEdit: boolean;
}) {
  const { t } = useTranslation('hints');
  const save = useSaveHintSettings(useSignedInUser());
  const isAccepted = settings.acceptedStatementVersion === settings.statementVersion;
  const [accepts, setAccepts] = useState(false);
  const [enabled, setEnabled] = useState(settings.enabled);
  const [budget, setBudget] = useState(String(settings.monthlyBudgetMicroUsd / MICRO));
  const [isSubmitted, setSubmitted] = useState(false);

  const dollars = Number(budget);
  const isBudgetValid = budget.trim() !== '' && Number.isFinite(dollars) && dollars >= 0;
  const needsBudget = enabled && !(dollars > 0);
  const isLocked = settings.governmentLocked;

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (!isBudgetValid || needsBudget) return;
    save.mutate({
      rowVersion: settings.rowVersion,
      patch: {
        enabled,
        monthlyBudgetMicroUsd: Math.round(dollars * MICRO),
        ...(accepts ? { acceptStatementVersion: settings.statementVersion } : {}),
      },
    });
  };

  return (
    <Card
      title={t('settings.installation')}
      actions={
        <Badge tone={settings.enabled ? 'success' : 'neutral'}>
          {t(settings.enabled ? 'settings.on' : 'settings.off')}
        </Badge>
      }
    >
      <form className="flex max-w-prose flex-col gap-3" onSubmit={submit} noValidate>
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium">{t('settings.statementTitle')}</p>
          <p className="text-sm text-text-muted">{t('settings.statement')}</p>
          <p className="text-sm text-text-muted">{t('settings.practiceNow')}</p>
        </div>
        {isLocked && <p role="alert">{t('settings.locked')}</p>}
        {!mayEdit && <p className="text-sm text-text-muted">{t('settings.readOnly')}</p>}
        <fieldset className="flex flex-col gap-3" disabled={!mayEdit || isLocked}>
          {!isAccepted && (
            <label className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                className="size-5"
                checked={accepts}
                onChange={(event) => {
                  setAccepts(event.target.checked);
                }}
              />
              {t('settings.accept')}
            </label>
          )}
          <TextField
            label={t('settings.budget')}
            hint={t('settings.budgetHint')}
            error={
              isSubmitted && (!isBudgetValid || needsBudget)
                ? t('settings.budgetNeeded')
                : undefined
            }
            type="number"
            inputMode="decimal"
            min={0}
            step="any"
            dir="ltr"
            value={budget}
            onChange={(event) => {
              setBudget(event.target.value);
            }}
          />
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              className="size-5"
              checked={enabled}
              onChange={(event) => {
                setEnabled(event.target.checked);
              }}
            />
            {t('settings.enabled')}
          </label>
          <div className="flex items-center gap-3">
            <Button type="submit" isLoading={save.isPending}>
              {t('settings.save')}
            </Button>
            {save.isSuccess && <p role="status">{t('settings.saved')}</p>}
          </div>
        </fieldset>
        {save.error && <ErrorState title={t('failed')} error={save.error} headingLevel={3} />}
      </form>
    </Card>
  );
}
