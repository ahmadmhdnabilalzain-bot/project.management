import type { Loaded } from '../state/use-read';
import { useWords } from '../state/language';
import { Button, Notice, Words } from './kit';

export const time = (at: number, language: 'en' | 'ar'): string =>
  new Date(at).toLocaleString(language === 'ar' ? 'ar-AE' : 'en-AE', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

/** What is said above a list: nothing when fresh, the age of a copy, or why there is none. */
export function Freshness<T>({ loaded }: { readonly loaded: Loaded<T> & { reload: () => void } }) {
  const { t, language } = useWords();
  if (loaded.state === 'loading') return <Words tone="textFaint">…</Words>;
  if (loaded.state === 'failed') {
    return (
      <>
        <Notice tone="critical">{t(loaded.offline ? 'noSignal' : 'retry')}</Notice>
        <Button quiet label={t('retry')} onPress={loaded.reload} />
      </>
    );
  }
  return loaded.stale ? <Notice>{`${t('offline')} · ${time(loaded.at, language)}`}</Notice> : null;
}
