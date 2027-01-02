import { groupByLanguage } from './locale-files';
import type { ShellNamespaces } from './resources';

/**
 * The shell's strings in Arabic, in a file of their own: only a reader of Arabic downloads them.
 * Imported dynamically by `language-loader.ts` and nowhere else, or they land in the first load.
 */
// The glob pattern must be a literal for Vite; `locale-files.test.ts` compares it with the English one.
const files = import.meta.glob('../locales/ar/{auth,common,errors,failures,shell,ui}.json', {
  eager: true,
  import: 'default',
});

const { failures, errors, ...others } = groupByLanguage(files as Record<string, object>).ar;

export const arabic = {
  ...others,
  errors: { ...failures, ...errors },
} as unknown as ShellNamespaces;
