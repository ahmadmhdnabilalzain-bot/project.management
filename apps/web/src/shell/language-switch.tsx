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
      className="min-h-9 rounded-control border border-white/40 px-3 py-1.5 text-sm font-medium hover:bg-white/10"
      lang={target}
      dir={directionOf(target)}
      aria-label={t('language.switchTo', { language: targetName })}
      onClick={() => void i18n.changeLanguage(target)}
    >
      {targetName}
    </button>
  );
}
