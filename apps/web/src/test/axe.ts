import { waitFor } from '@testing-library/react';
import axe from 'axe-core';

/**
 * A page sets its title in an effect, a moment after its heading shows. The real app starts with
 * the title of `index.html`, jsdom with none, so a check in between would blame the page.
 */
const titleIsSet = () =>
  waitFor(() => {
    if (document.title === '') throw new Error('The page has no title.');
  });

/** Serious and critical axe violations on the whole document, as `rule: selectors` lines. */
export async function seriousViolations(): Promise<string[]> {
  await titleIsSet();
  const results = await axe.run(document.documentElement, {
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
    },
    // jsdom has no layout engine, so contrast is verified in the Playwright e2e instead.
    rules: { 'color-contrast': { enabled: false } },
  });
  return results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map(
      (violation) =>
        `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`,
    );
}

/**
 * Physical-direction utility classes found on rendered elements: they would not mirror in RTL.
 * `PHYSICAL_UTILITY` accepts margin, padding, inset, text-align, border and radius utilities
 * written with an l or r side (see `scripts/physical-direction.mjs` for the full list); it
 * rejects their logical s/e/start/end forms.
 */
const PHYSICAL_UTILITY =
  /^(?:-?[mp][lr]-|-?(?:left|right)-|text-(?:left|right)$|border-[lr](?:-|$)|rounded-[lr](?:-|$))/;
// Strips variant prefixes such as "md:hover:" so only the utility itself is tested.
const VARIANT_PREFIX = /^.*:/;
// Splits a class attribute on whitespace: "a  b" gives ["a", "b"].
const WHITESPACE = /\s+/;

export function physicalDirectionClasses(root: ParentNode): string[] {
  return [...root.querySelectorAll('[class]')]
    .flatMap((element) => (element.getAttribute('class') ?? '').split(WHITESPACE))
    .filter((token) => PHYSICAL_UTILITY.test(token.replace(VARIANT_PREFIX, '')));
}
