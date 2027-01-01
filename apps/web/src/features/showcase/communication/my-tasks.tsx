import { Link } from '@tanstack/react-router';
import { useProjectDetailQuery } from '../../../api/projects';
import { Card } from '../../../components/ui';
import { useProjects } from '../../../shell/projects';
import { useProjectId } from '../../../shell/use-project-id';
import { useSignedInUser } from '../../auth/session-context';
import { AREAS, pagesFor } from '../areas';
import { PreviewMark } from '../ui/preview-mark';
import { showcaseHref } from '../ui/record-link';
import { viewerFor } from '../viewer';
import { ActionPill, useActions, usePersonaId, useWords } from './common';
import { tasksOfPerson } from './model';

const SHOWN = 4;

/** The actions of the weekly meetings that wait for this person: to do, or to check. */
export function MyTasks() {
  const { t, pick, when } = useWords();
  const user = useSignedInUser();
  const named = useProjectId();
  const { projects } = useProjects();
  // The home of all projects names none; its example tasks are those of the first.
  const projectId = named ?? projects[0]?.id;
  const project = useProjectDetailQuery(user, projectId).data;
  const company = user.organisations.find((o) => o.organisationId === project?.organisationId);
  const viewer = project && viewerFor(project.partyType, company?.name);
  const persona = usePersonaId(viewer?.companyId);
  const actions = useActions();
  const area = AREAS.find((a) => a.id === 'communication');
  const hasPage = viewer && area && pagesFor(area, viewer).some((p) => p.slug === 'actions');
  if (!projectId || !viewer?.companyId || !persona || !hasPage) return null;
  const mine = tasksOfPerson(persona, actions).toSorted((a, b) => a.dueDay - b.dueDay);
  if (mine.length === 0) return null;
  return (
    <Card title={t('fromMeetings')} actions={<PreviewMark />}>
      <div className="flex flex-col gap-2">
        <ul className="flex flex-col gap-2">
          {mine.slice(0, SHOWN).map((action) => (
            <li key={action.code} className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 text-sm">
                <Link
                  to={showcaseHref(projectId, `communication/actions/${action.code}`)}
                  className="text-accent-text underline"
                >
                  <bdi dir="ltr">{action.code}</bdi>
                </Link>{' '}
                {pick(action.title, action.titleAr)}
                <span className="block text-text-muted">
                  {action.owner === persona
                    ? `${t('byWhen')}: ${when(action.dueDay)}`
                    : `${t('checkOn')}: ${when(action.nextCheckDay ?? action.dueDay)}`}
                </span>
              </span>
              <ActionPill state={action.state} />
            </li>
          ))}
        </ul>
        <p className="text-sm">
          <Link
            to={showcaseHref(projectId, 'communication/actions')}
            className="text-accent-text underline"
          >
            {t('allActions', { number: mine.length })}
          </Link>
        </p>
      </div>
    </Card>
  );
}
