import axe from 'axe-core';

/** Serious and critical axe violations on the document, as `rule: selectors` lines. */
export async function seriousViolations(): Promise<string[]> {
  const results = await axe.run(document.documentElement, {
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    },
    // jsdom has no layout engine, so contrast is held by the token tests and the screenshots.
    rules: { 'color-contrast': { enabled: false } },
  });
  return results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((node) => node.target.join(' ')).join(', ')}`);
}
