/** Conversations between the companies that have an account, each on a record or in a channel. */
import { defineArea } from '../define-area';
import { ChatIcon } from './chat-icon';

export const area = defineArea({
  id: 'chat',
  order: 75,
  // Not a module of its own yet: it hangs on a core module, so no switch hides it by accident.
  moduleId: 'notifications',
  icon: ChatIcon,
  title: { en: 'Chat', ar: 'المحادثات' },
  pages: [
    {
      slug: 'conversations',
      title: { en: 'Conversations', ar: 'المحادثات' },
      isFor: (party) => party.side !== 'other',
      load: () => import('./conversations-page').then((m) => m.ConversationsPage),
    },
  ],
  links: (viewer) => import('./links').then((m) => m.chatLinks(viewer)),
});
