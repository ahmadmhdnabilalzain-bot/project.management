import {
  getProjectContractDatesRoute,
  getStageRoute,
  type ContractDatesView,
  type ProjectDetail,
  type StageView,
} from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { unexpectedAnswer } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import type { RouteResult } from '../../api/client';
import { projectQueryKeys } from '../../api/query-keys';
import { useFormatters } from '../../i18n/use-formatters';
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';

/**
 * One line about the project, under its name: the stage it is at and the completion date of its
 * main contract. A fact that is refused, not known or not answered is left out, without a word.
 */
export function ProjectFacts({ project }: { readonly project: ProjectDetail }) {
  const { t } = useTranslation('overview');
  const format = useFormatters();
  const client = useApiClient();
  const user = useSignedInUser();
  const can = useCan();
  const { projectId } = project;
  const key = projectQueryKeys.detail(user, projectId);

  const stage = useQuery({
    queryKey: [...key, 'stage'],
    enabled: can('project_stage:view'),
    queryFn: async ({ signal }) => {
      const answer: RouteResult<typeof getStageRoute> = await client.call(getStageRoute, {
        signal,
        params: { projectId },
      });
      const view: StageView = answer.data;
      return view.stage;
    },
  });
  const completion = useQuery({
    queryKey: [...key, 'contract-dates'],
    enabled: can('contract:view'),
    queryFn: async ({ signal }) => {
      const answer: RouteResult<typeof getProjectContractDatesRoute> = await client.call(
        getProjectContractDatesRoute,
        { signal, params: { projectId } },
      );
      if (answer.status !== 200) {
        throw unexpectedAnswer(getProjectContractDatesRoute.operationId, answer.status);
      }
      const dates: ContractDatesView = answer.data;
      return dates.currentCompletionDate;
    },
  });

  const facts = [
    stage.data && t('facts.stage', { stage: t(`stage.${stage.data}`) }),
    completion.data &&
      t('facts.completion', { date: format.date(new Date(`${completion.data}T00:00:00.000Z`)) }),
  ].filter((fact): fact is string => Boolean(fact));

  return (
    <ul
      aria-label={t('facts.label')}
      className="flex min-h-6 flex-wrap items-center gap-x-5 text-text-muted"
    >
      {facts.map((fact) => (
        <li key={fact}>{fact}</li>
      ))}
    </ul>
  );
}
