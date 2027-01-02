import { I18nManager } from 'react-native';

/** The phone turns the layout around at its next start: React Native reads direction once. */
export function setDirection(language: 'en' | 'ar'): void {
  // Both follow the choice: on an Arabic phone, allowing alone would keep English right to left.
  I18nManager.allowRTL(language === 'ar');
  I18nManager.forceRTL(language === 'ar');
}

/** A phone in a right-to-left layout already starts every line on the right, English names too. */
export function startAligned(_language: 'en' | 'ar'): { textAlign?: 'right' } {
  return {};
}
