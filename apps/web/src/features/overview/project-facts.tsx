import { type ProjectDetail } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { useFormatters } from '../../i18n/use-formatters';
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';
import { useProjectStage } from '../../api/use-project-stage';
import { useCompletionDate, useLastMeeting } from './overview-queries';

/**
 * One line about the project, under its name: the stage it is at and the completion date of its
 * main contract. A fact that is refused, not known or not answered is left out, without a word.
 */
export function ProjectFacts({ project }: { readonly project: ProjectDetail }) {
  const { t } = useTranslation('overview');
  const format = useFormatters();
  const user = useSignedInUser();
  const can = useCan();
  const { projectId } = project;
  const stage = useProjectStage(user, projectId, can('project_stage:view'));
  const completion = useCompletionDate(user, projectId, can('contract:view'));
  const meeting = useLastMeeting(user, projectId, can('meeting:view'));

  const day = (date: string) => format.date(new Date(`${date}T00:00:00.000Z`));
  const facts = [
    stage.data && t('facts.stage', { stage: t(`stage.${stage.data.stage}`) }),
    completion.data && t('facts.completion', { date: day(completion.data) }),
    meeting.data && t('facts.meeting', { date: day(meeting.data) }),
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
