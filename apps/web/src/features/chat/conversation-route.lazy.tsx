import { createLazyRoute } from '@tanstack/react-router';
import { ChatScreen } from './namespace';

export const lazyRoute = createLazyRoute('/projects/$projectId/chat/$conversationId')({
  component: ChatScreen,
});
