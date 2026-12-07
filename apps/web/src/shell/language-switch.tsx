import { useTranslation } from 'react-i18next';
import { directionOf, isLanguage, type Language } from '../i18n/resources';

/** One button that flips between English and Arabic. Its label is the *target* language, written in that language. */
export function LanguageSwitch() {
  const { t, i18n } = useTranslation('shell');
  const current: Language = isLanguage(i18n.resolvedLanguage) ? i18n.resolvedLanguage : 'en';
  const target: Language = current === 'en' ? 'ar' : 'en';
  const targetName = t('language.targetName');

  return (
    <button
      type="button"
      className="min-h-11 rounded-control border border-border bg-surface px-3 py-1.5 text-sm font-medium text-text transition-colors duration-(--dur-fast) ease-out hover:border-text hover:bg-surface-2 md:min-h-9"
      lang={target}
      dir={directionOf(target)}
      aria-label={t('language.switchTo', { language: targetName })}
      onClick={() => void i18n.changeLanguage(target)}
    >
      {targetName}
    </button>
  );
}
