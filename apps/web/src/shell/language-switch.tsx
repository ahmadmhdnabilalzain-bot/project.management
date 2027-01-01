import { useTranslation } from 'react-i18next';
import { switchLanguage } from '../i18n/language-loader';
import { directionOf, isLanguage, type Language } from '../i18n/resources';

/** One button that flips between English and Arabic. Its label is the *target* language, written in that language. */
export function LanguageSwitch() {
  const { t, i18n } = useTranslation('shell');
  const current: Language = isLanguage(i18n.resolvedLanguage) ? i18n.resolvedLanguage : 'en';
  const target: Language = current === 'en' ? 'ar' : 'en';
  const targetName = t('language.targetName');

  // Both languages as words; the one in use is underlined, the other one is the button.
  return (
    <span className="inline-flex items-center gap-1 text-sm">
      <span
        aria-hidden="true"
        lang={current}
        dir={directionOf(current)}
        className="border-b border-ink px-1 py-1 text-ink max-md:hidden"
      >
        {t('language.name')}
      </span>
      <button
        type="button"
        className="min-h-11 min-w-11 rounded-control px-2 text-text-faint transition-colors duration-(--dur-fast) hover:text-ink md:min-h-9"
        lang={target}
        dir={directionOf(target)}
        aria-label={t('language.switchTo', { language: targetName })}
        onClick={() => void switchLanguage(i18n, target)}
      >
        {targetName}
      </button>
    </span>
  );
}
