import arAssistant from '../../locales/ar/assistant.json';
import enAssistant from '../../locales/en/assistant.json';
import type { NamespaceBundle } from '../../i18n/lazy-namespace';

export const assistantStrings: NamespaceBundle = { en: enAssistant, ar: arAssistant };

declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly assistant: typeof enAssistant;
  }
}
