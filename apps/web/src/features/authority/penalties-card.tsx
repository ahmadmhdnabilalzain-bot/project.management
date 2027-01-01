import type { AuthorityChoices, AuthorityVisitDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, ErrorState, Skeleton } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import type { AuthorityMutation } from './commands';
import { NewPenaltyDialog } from './new-penalty-dialog';
import { PenaltyItem } from './penalty-item';
import { usePenalties } from './queries';

interface Props {
  readonly visit: AuthorityVisitDetail;
  readonly command: AuthorityMutation;
  readonly projectId: string;
  readonly choices: AuthorityChoices | undefined;
}

/** What the authority imposed after this visit. The amount shows only to those it answers. */
export function PenaltiesCard({ visit, command, projectId, choices }: Props) {
  const { t } = useTranslation('authority');
  const user = useSignedInUser();
  const list = usePenalties(user, projectId, visit.id);
  const [isCreating, setCreating] = useState(false);
  // Nothing is imposed before the authority has answered.
  if (visit.status !== 'result_recorded' || visit.result === 'not_held') return null;

  return (
    <Card title={t('penalties.title')}>
      {list.isPending && <Skeleton />}
      {list.error && !list.data && (
        <ErrorState
          title={t('loadFailed')}
          error={list.error}
          onRetry={() => void list.refetch()}
          headingLevel={3}
        />
      )}
      {list.data?.items.length === 0 && <p className="text-text-muted">{t('penalties.none')}</p>}
      <ul>
        {list.data?.items.map((penalty) => (
          <PenaltyItem
            key={penalty.id}
            penalty={penalty}
            command={command}
            projectId={projectId}
            choices={choices}
          />
        ))}
      </ul>
      {list.data?.mayCreate && (
        <Button
          className="mt-2"
          variant="secondary"
          onClick={() => {
            command.reset();
            setCreating(true);
          }}
        >
          {t('penalties.new')}
        </Button>
      )}
      {isCreating && (
        <NewPenaltyDialog
          visit={visit}
          command={command}
          projectId={projectId}
          choices={choices}
          onClose={() => {
            setCreating(false);
          }}
        />
      )}
    </Card>
  );
}
