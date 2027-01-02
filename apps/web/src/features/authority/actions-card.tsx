import type { AuthorityAction, AuthorityChoices, AuthorityVisitDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import type { AuthorityMutation } from './commands';
import { FormDialog } from './form-dialog';
import { useAuthorityNames } from './names';

const TONE = { open: 'warning', done: 'info', closed: 'success' } as const;

/** The authority's comments: one company does each, another person confirms it. */
export function ActionsCard({
  visit,
  command,
  choices,
}: {
  readonly visit: AuthorityVisitDetail;
  readonly command: AuthorityMutation;
  readonly choices: AuthorityChoices | undefined;
}) {
  const { t } = useTranslation('authority');
  const { company } = useAuthorityNames(choices);
  const format = useFormatters();
  const [reopening, setReopening] = useState<AuthorityAction>();

  return (
    <Card title={t('actions.title')}>
      {visit.actions.length === 0 && <p className="text-text-muted">{t('actions.none')}</p>}
      <ul>
        {visit.actions.map((action) => (
          <li key={action.id} className="border-b border-divider py-3 last:border-b-0">
            <p className="break-words">
              <bdi>{action.text}</bdi>
            </p>
            <p className="text-sm text-text-muted">
              {t(`severity.${action.severity}`)} · <bdi>{company(action.assignedOrgId)}</bdi> ·{' '}
              {t('actions.due', { date: format.date(new Date(action.dueOn)) })}
              {action.overdue && <strong className="ms-2">{t('actions.overdue')}</strong>}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={TONE[action.status]}>{t(`actions.${action.status}`)}</Badge>
              {action.may.done && (
                <Button
                  variant="secondary"
                  disabled={command.isPending}
                  onClick={() => {
                    command.mutate({
                      kind: 'done',
                      actionId: action.id,
                      version: action.rowVersion,
                    });
                  }}
                >
                  {t('actions.markDone')}
                </Button>
              )}
              {action.may.close && (
                <Button
                  disabled={command.isPending}
                  onClick={() => {
                    command.mutate({
                      kind: 'confirm',
                      actionId: action.id,
                      version: action.rowVersion,
                    });
                  }}
                >
                  {t('actions.confirm')}
                </Button>
              )}
              {action.may.reopen && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    command.reset();
                    setReopening(action);
                  }}
                >
                  {t('actions.reopen')}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {reopening && (
        <FormDialog
          title={t('actions.reopen')}
          submitLabel={t('actions.reopen')}
          fields={[{ name: 'reason', label: t('reason'), type: 'area' }]}
          isBusy={command.isPending}
          error={command.error}
          onClose={() => {
            setReopening(undefined);
          }}
          onSave={({ reason = '' }) => {
            command.mutate(
              { kind: 'reopen', actionId: reopening.id, version: reopening.rowVersion, reason },
              {
                onSuccess: () => {
                  setReopening(undefined);
                },
              },
            );
          }}
        />
      )}
    </Card>
  );
}
