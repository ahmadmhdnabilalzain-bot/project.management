import { I18nManager } from 'react-native';

/** The phone turns the layout around at its next start: React Native reads direction once. */
export function setDirection(language: 'en' | 'ar'): void {
  I18nManager.allowRTL(true);
  I18nManager.forceRTL(language === 'ar');
}
