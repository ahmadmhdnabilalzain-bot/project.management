export function setDirection(language: 'en' | 'ar'): void {
  document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
  document.documentElement.lang = language;
}
