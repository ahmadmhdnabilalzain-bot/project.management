import { NoticeIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { NOTICES_PATH } from './paths';

export const navEntry: NavEntry = {
  id: 'contract-notices',
  moduleId: 'commercial-terms',
  labelKey: 'nav.contractNotices',
  icon: NoticeIcon,
  to: NOTICES_PATH,
  scope: 'project',
  descriptionKey: 'section.contractNotices',
  requiredPermission: 'contract_notice:view',
  order: NAV_ORDER.module,
};
