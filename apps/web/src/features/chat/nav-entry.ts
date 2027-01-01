import { ChatIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';
import { CHAT_PERMISSIONS } from './permissions';

export const navEntry: NavEntry = {
  id: 'chat',
  moduleId: 'chat',
  label: { en: 'Chat', ar: 'المحادثات' },
  icon: ChatIcon,
  to: '/projects/$projectId/chat',
  scope: 'project',
  requiredPermission: CHAT_PERMISSIONS.view,
  order: NAV_ORDER.module,
  // In the demo build the real chat stands where the example page stood.
  replaces: 'showcase.chat.conversations',
};
