// Fails when something leaves its card or the page. Same rules as the site mock-ups.
const path = require('node:path');
const { findOverflow } = require('../site/layout.cjs');

const PAGES = {
  work: ['default', 'waiting', 'empty'],
  'work-consultant': ['default', 'waiting'],
  'work-client': ['default', 'waiting'],
  people: ['default'],
  person: ['default', 'reveal'],
  upload: ['default', 'checking', 'note', 'not_run'],
  renewals: ['default'],
  matrix: ['default'],
  'matrix-host': ['default'],
  'people-host': ['default', 'partial'],
  'renewals-host': ['default'],
  'not-found': ['default'],
  attendance: ['default', 'offline'],
  review: ['default', 'rejecting'],
  manual: ['default', 'saved'],
  muster: ['default'],
  'attendance-host': ['default', 'partial'],
};
const SIZES = [
  [1440, 900],
  [390, 844],
];

async function main() {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const errors = [];
  for (const [file, states] of Object.entries(PAGES))
    for (const state of states)
      for (const lang of ['en', 'ar'])
        for (const [width, height] of SIZES) {
          const page = await browser.newPage({ viewport: { width, height } });
          page.on('pageerror', (error) => errors.push(`${file}: ${error.message}`));
          await page.goto(
            `file://${path.join(__dirname, `${file}.html`)}?lang=${lang}&state=${state}`,
          );
          await page.evaluate(() => document.fonts.ready);
          for (const line of await page.evaluate(findOverflow))
            errors.push(`${file} ${state} ${lang} ${width}: ${line}`);
          await page.close();
        }
  await browser.close();
  console.log(errors.length ? errors.join('\n') : 'layout: nothing leaves its card or the page');
  process.exitCode = errors.length ? 1 : 0;
}

module.exports = { PAGES, SIZES };
if (require.main === module) main();
