import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, ErrorState } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { useProjectHintSettings, useSaveProjectHintSettings } from './settings-queries';

/** One project's switch. The guests' terms are confirmed once, before it first goes on. */
export function ProjectSwitch({
  projectId,
  name,
  mayEdit,
}: {
  readonly projectId: string;
  readonly name: string;
  readonly mayEdit: boolean;
}) {
  const { t } = useTranslation('hints');
  const user = useSignedInUser();
  const settings = useProjectHintSettings(user, projectId);
  const save = useSaveProjectHintSettings(user, projectId);
  const [confirms, setConfirms] = useState(false);
  const current = settings.data;

  return (
    <li className="flex flex-col gap-2 border-t border-divider py-3 first:border-t-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex flex-wrap items-center gap-2">
          <bdi>{name}</bdi>
          {current && (
            <Badge tone={current.enabled ? 'success' : 'neutral'}>
              {t(current.enabled ? 'settings.on' : 'settings.off')}
            </Badge>
          )}
        </span>
        {current && mayEdit && (
          <Button
            size="sm"
            variant="secondary"
            aria-label={`${t(current.enabled ? 'settings.turnOff' : 'settings.turnOn')}: ${name}`}
            isLoading={save.isPending}
            disabled={!current.enabled && !current.guestTermsConfirmed && !confirms}
            onClick={() => {
              save.mutate({
                rowVersion: current.rowVersion,
                patch: {
                  enabled: !current.enabled,
                  ...(confirms ? { guestTermsConfirmed: true as const } : {}),
                },
              });
            }}
          >
            {t(current.enabled ? 'settings.turnOff' : 'settings.turnOn')}
          </Button>
        )}
      </div>
      {current && mayEdit && !current.guestTermsConfirmed && (
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input
            type="checkbox"
            className="size-5 shrink-0"
            checked={confirms}
            onChange={(event) => {
              setConfirms(event.target.checked);
            }}
          />
          {t('settings.guestTerms')}
        </label>
      )}
      {settings.error && current === undefined && (
        <ErrorState
          title={t('failed')}
          error={settings.error}
          headingLevel={3}
          onRetry={() => void settings.refetch()}
        />
      )}
      {save.error && <ErrorState title={t('failed')} error={save.error} headingLevel={3} />}
    </li>
  );
}
