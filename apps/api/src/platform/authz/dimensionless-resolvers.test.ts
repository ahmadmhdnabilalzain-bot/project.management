import { readFileSync, readdirSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The resolvers that may set `dimensions: 'none'`, each with the reason. Declaring it skips the
 * discipline and location limits of a role, so a new file here is a security decision. The record
 * type must also be on `TYPES_WITHOUT_DIMENSIONS` in `@pm/policy`.
 */
const MAY_DECLARE: Readonly<Record<string, string>> = {
  'modules/attendance-headcount/headcount.resource.ts':
    'The headcount is a count of the whole project: it has no discipline and no location.',
  'modules/dashboards/dashboard.resource.ts':
    'Opening the landing page shows nothing by itself: each widget reads through its own rights.',
  'modules/authority-approvals/register/authority.access.ts':
    'Every route of the register: a gate concerns the whole project, never one trade or place.',
  'modules/document-control/register/drawing.resource.ts':
    'Reading the drawing register: every drawing of the project is listed to everyone on it.',
  'modules/forms/form-template.resource.ts':
    'a form template is a company library document: it belongs to no trade and no area',
  'modules/forms/submissions/submission.access.ts':
    'a filled-in form belongs to no trade, and has no place until one is chosen',
  'modules/handover/closeout-item.notify-describe.ts':
    'Telling of an item: every party reads the whole package, as in the handover access.',
  'modules/handover/closeout.attachments.ts':
    'Reading the files of an item: every party reads the whole package.',
  'modules/handover/handover.access.ts':
    'Only the two reads closeout:view and toc:view: the package belongs to every trade and place.',
  'modules/platform/org-chart/org-chart.resource.ts':
    'a seat on the organisation chart belongs to a company: no trade and no area',
  'modules/platform/responsibility/responsibility.resource.ts':
    'The matrix covers every trade and area of the project.',
  'modules/progress/plan.resource.ts':
    'the weights and the baseline programme are of the whole project, across every trade',
  'modules/progress/reports/report.resource.ts':
    'a progress report seals the whole project: it belongs to no trade and no area',
  'modules/regulations/regulations.resource.ts':
    'the reference of rules is published text: it belongs to no trade and no area',
  'modules/site/site.resource.ts':
    'site settings and weather, read or typed, belong to the whole project',
  'modules/tendering/tendering.access.ts':
    'A tender is read by the participants on it: it has no discipline and no location.',
};

const SOURCE = fileURLToPath(new URL('../../', import.meta.url));

/** Any assignment of the property, whatever the value is written as. */
const DECLARES = /\bdimensions\s*(?::|=(?!=))/;

const declaring = (): string[] =>
  readdirSync(SOURCE, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .filter((file) => DECLARES.test(readFileSync(`${SOURCE}${file}`, 'utf8')))
    .map((file) => relative(SOURCE, `${SOURCE}${file}`).split(sep).join('/'))
    .sort();

describe("resolvers that declare dimensions 'none'", () => {
  it('are exactly the listed ones', () => {
    expect(declaring()).toEqual(Object.keys(MAY_DECLARE).sort());
  });

  it('would be found however the declaration is written', () => {
    for (const line of ["dimensions: 'none',", 'dimensions: NONE', "r.dimensions = 'none'"]) {
      expect(DECLARES.test(line)).toBe(true);
    }
  });
});
