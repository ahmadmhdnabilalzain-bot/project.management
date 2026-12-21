/*
 * Puts the theme on <html data-theme> before the first paint, so there is no flash of the wrong
 * theme. A classic script, loaded blocking from <head>; it is a file (not inline) because the
 * Content-Security-Policy allows scripts from 'self' only.
 *
 * It repeats the storage key and the resolution of src/theme/theme-preference.ts;
 * src/theme/theme-boot.test.ts runs this file against that module so the two cannot drift.
 * Storage can be blocked or throw (private windows, site data off): then the system setting
 * decides, and the app (ThemeProvider) takes over once it starts.
 *
 * It also sets the browser chrome colour (<meta name="theme-color">) for the chosen theme. The two
 * canvas colours sit on that tag as data-light and data-dark, so no colour is written here;
 * src/brand.test.ts checks them against the canvas tokens.
 */
(function () {
  var theme = 'light';
  var saved = null;
  try {
    saved = window.localStorage.getItem('pm.theme');
  } catch (error) {
    saved = null;
  }
  if (saved === 'light' || saved === 'dark') {
    theme = saved;
  } else {
    try {
      if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
        theme = 'dark';
      }
    } catch (error) {
      theme = 'light';
    }
  }
  document.documentElement.setAttribute('data-theme', theme);
  var chrome = document.querySelector('meta[name="theme-color"]');
  var colour = chrome && chrome.getAttribute('data-' + theme);
  if (colour) {
    chrome.setAttribute('content', colour);
  }
})();
