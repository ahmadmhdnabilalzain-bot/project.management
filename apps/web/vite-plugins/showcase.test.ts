import { describe, expect, it } from 'vitest';
import { isShowcaseFile, yamlModule } from './showcase';

describe('what a production build must not hold', () => {
  it.each([
    '/repo/apps/web/src/features/showcase/money/claims-page.tsx',
    'apps/web/src/features/showcase/money/pictures/tile.webp',
    '/repo/docs/design/demo-seed/05-money-and-permits.yaml',
  ])('includes_%s', (file) => {
    expect(isShowcaseFile(file)).toBe(true);
  });

  it.each([
    '/repo/apps/web/src/features/submittals/register-page.tsx',
    '/repo/apps/web/src/config/no-showcase.ts',
    '/repo/apps/web/public/theme-boot.js',
  ])('leaves_out_%s', (file) => {
    expect(isShowcaseFile(file)).toBe(false);
  });
});

describe('a YAML file as a module', () => {
  it('exports_the_data_as_it_stands', () => {
    const code = yamlModule("a:\n  - due_day: -3\n    note: 'by {date:2}'\n", 'x.yaml');

    expect(code).toBe('export default {"a":[{"due_day":-3,"note":"by {date:2}"}]};');
  });

  it('names_the_file_that_cannot_be_read', () => {
    expect(() => yamlModule('a: [', 'broken.yaml')).toThrow(/broken\.yaml/);
  });
});
