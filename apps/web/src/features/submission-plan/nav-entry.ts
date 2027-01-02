import { ScheduleIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { SUBMISSION_PLAN_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'submissionPlan',
  moduleId: 'document-control',
  labelKey: 'nav.submissionPlan',
  icon: ScheduleIcon,
  to: '/projects/$projectId/document-control/submission-plan',
  scope: 'project',
  descriptionKey: 'section.submissionPlan',
  requiredPermission: SUBMISSION_PLAN_PERMISSIONS.view,
  order: NAV_ORDER.module,
};
