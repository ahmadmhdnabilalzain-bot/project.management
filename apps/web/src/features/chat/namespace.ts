import ar from '../../locales/ar/chat.json';
import en from '../../locales/en/chat.json';
import { withNamespace } from '../../i18n/lazy-namespace';
import { ChatPage } from './chat-page';

declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly chat: typeof en;
  }
}

export const ChatScreen = withNamespace('chat', { en, ar }, ChatPage);
