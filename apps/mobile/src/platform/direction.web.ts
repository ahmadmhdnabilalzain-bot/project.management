export function setDirection(language: 'en' | 'ar'): void {
  document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
  document.documentElement.lang = language;
}

/** A browser sends an English name in an Arabic page to the left unless it is told otherwise. */
export function startAligned(language: 'en' | 'ar'): { textAlign?: 'right' } {
  return language === 'ar' ? { textAlign: 'right' } : {};
}
