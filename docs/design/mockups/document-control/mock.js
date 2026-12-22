// Static mock-up only. `?lang=ar` switches text and direction; every string has both languages in the markup.
const lang = new URLSearchParams(location.search).get('lang') === 'ar' ? 'ar' : 'en';
document.documentElement.lang = lang;
document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
for (const el of document.querySelectorAll('[data-ar]')) {
  if (lang !== 'ar') continue;
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') el.placeholder = el.dataset.ar;
  else el.textContent = el.dataset.ar;
}
const other = document.querySelector('.lang');
other.textContent = lang === 'ar' ? 'English' : 'العربية';
other.addEventListener('click', () => {
  location.search = lang === 'ar' ? '' : '?lang=ar';
});
