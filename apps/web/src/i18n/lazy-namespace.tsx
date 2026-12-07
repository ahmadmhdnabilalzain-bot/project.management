import type { i18n as I18n } from 'i18next';
import type { ComponentType, FunctionComponent } from 'react';
import { useTranslation } from 'react-i18next';
import { SUPPORTED_LANGUAGES, type Language } from './resources';

/** One feature namespace in every supported language. */
export type NamespaceBundle = Readonly<Record<Language, object>>;

/** Registers a feature namespace on an i18n instance. Safe to call on every render: it adds once. */
export function ensureNamespace(i18n: I18n, namespace: string, bundle: NamespaceBundle): void {
  SUPPORTED_LANGUAGES.filter((language) => !i18n.hasResourceBundle(language, namespace)).forEach(
    (language) => {
      i18n.addResourceBundle(language, namespace, bundle[language]);
    },
  );
}

/**
 * Wraps a page so its namespace is registered before it renders. The strings are imported by
 * the page's lazy route file, so they travel in that route's chunk, not the initial bundle.
 * Both languages are registered at once, so switching language needs no second load.
 */
export function withNamespace<Props extends object>(
  namespace: string,
  bundle: NamespaceBundle,
  Page: ComponentType<Props>,
): FunctionComponent<Props> {
  function WithNamespace(props: Props) {
    const { i18n } = useTranslation();
    ensureNamespace(i18n, namespace, bundle);
    return <Page {...props} />;
  }
  WithNamespace.displayName = `WithNamespace(${namespace})`;
  return WithNamespace;
}
