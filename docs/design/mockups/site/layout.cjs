// Fails when a visible element is wider than its card or the page, or a phone card is off-centre.
// Run on its own (`node layout.cjs`) or through check.py. Needs Playwright with a Chromium browser.
const path = require('node:path');

const PAGES = {
  report: ['default', 'offline', 'copied', 'weather', 'partly', 'gate'],
  'report-client': [
    'default',
    'countersign',
    'countersign-sign',
    'countersign-return',
    'photo',
    'flag',
  ],
  inspection: ['default', 'filled', 'result', 'answered'],
  ncr: ['default', 'review', 'review-back'],
  reports: ['default', 'filtered', 'empty', 'nomatch'],
  inspections: ['default', 'filtered', 'empty', 'nomatch'],
  ncrs: ['default', 'filtered', 'empty', 'nomatch'],
  conflict: ['default', 'chosen', 'second', 'deleted', 'done'],
};
const SIZES = [
  [1440, 900],
  [390, 844],
];

// Runs in the page. Returns one line per element that sticks out sideways.
function findOverflow() {
  const width = document.documentElement.clientWidth;
  const name = (el) => `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`;
  const found = [];
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('svg, option') || !el.checkVisibility()) continue;
    const box = el.getBoundingClientRect();
    if (box.width <= 1) continue; // Screen reader only text.
    if (box.left < -1 || box.right > width + 1) found.push(`${name(el)} leaves the page`);
    const card = el.parentElement.closest('.card, .panel, .notice, .dialog');
    if (!card) continue;
    const outer = card.getBoundingClientRect();
    if (box.left < outer.left - 1 || box.right > outer.right + 1)
      found.push(`${name(el)} leaves ${name(card)}`);
  }
  if (width < 768) {
    for (const el of document.querySelectorAll('main .card')) {
      const box = el.getBoundingClientRect();
      if (el.checkVisibility() && Math.abs(box.left - (width - box.right)) > 1)
        found.push(`${name(el)} is off-centre: ${box.left} and ${width - box.right}`);
    }
  }
  // On a phone a register card opens its record from anywhere on it, not only from the reference.
  if (width < 768) {
    for (const item of document.querySelectorAll('.cards li')) {
      if (!item.checkVisibility()) continue;
      item.scrollIntoView({ block: 'center' });
      const box = item.getBoundingClientRect();
      const link = item.querySelector('a');
      for (const [x, y] of [
        [box.left + 8, box.bottom - 6],
        [box.right - 8, box.bottom - 6],
        [box.left + box.width / 2, box.top + box.height / 2],
      ])
        if (document.elementFromPoint(x, y)?.closest('a') !== link)
          found.push(`${name(item)} "${link.textContent}" is not tappable all over`);
    }
    window.scrollTo(0, 0);
  }
  // A decision bar fixed to the bottom must leave room to scroll the last card above it.
  const main = document.querySelector('main');
  for (const bar of document.querySelectorAll('.actionbar')) {
    if (!bar.checkVisibility() || getComputedStyle(bar).position !== 'fixed') continue;
    const room = parseFloat(getComputedStyle(main).paddingBottom);
    if (room < bar.offsetHeight)
      found.push(`the bar covers content: ${bar.offsetHeight} over ${room}`);
  }
  return [...new Set(found)];
}

// The global Playwright where there is one, else the web app's after `pnpm install`.
function loadChromium() {
  try {
    return require('playwright').chromium;
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    const web = path.join(__dirname, '../../../../apps/web/node_modules/@playwright/test');
    return require(web).chromium;
  }
}

async function main() {
  const chromium = loadChromium();
  const browser = await chromium.launch();
  const errors = [];
  for (const [file, states] of Object.entries(PAGES))
    for (const state of states)
      for (const lang of ['en', 'ar'])
        for (const [w, h] of SIZES) {
          const page = await browser.newPage({ viewport: { width: w, height: h } });
          const url = `file://${path.join(__dirname, `${file}.html`)}?lang=${lang}&state=${state}`;
          await page.goto(url);
          await page.evaluate(() => document.fonts.ready);
          for (const line of await page.evaluate(findOverflow))
            errors.push(`${file} ${state} ${lang} ${w}: ${line}`);
          await page.close();
        }
  await browser.close();
  console.log(errors.length ? errors.join('\n') : 'layout: nothing leaves its card or the page');
  process.exitCode = errors.length ? 1 : 0;
}

module.exports = { findOverflow };
if (require.main === module) main();
