import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MasterBranding } from './branding.js';
import { LABEL_LANGUAGES, type LabelLanguage, type LabelTree } from './labels.js';

/**
 * What the product ships, read from `dir`: `apps/web/src` in the repository, and a copy of its
 * `locales/` and `styles/tokens.css` in the API image.
 */
export function readMasterBranding(dir: string): MasterBranding {
  const read = (language: LabelLanguage): Record<string, LabelTree> => {
    const folder = join(dir, 'locales', language);
    return Object.fromEntries(
      readdirSync(folder).map((name) => [
        name.replace(/\.json$/, ''),
        JSON.parse(readFileSync(join(folder, name), 'utf8')) as LabelTree,
      ]),
    );
  };
  const [en, ar] = LABEL_LANGUAGES.map(read) as [ReturnType<typeof read>, ReturnType<typeof read>];
  return { labels: { en, ar }, tokensCss: readFileSync(join(dir, 'styles', 'tokens.css'), 'utf8') };
}
