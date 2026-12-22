import { realpathSync } from 'node:fs';
import { z } from 'zod';
import { ClientConfigError, type ClientConfigIssue } from './errors.js';
import { checkTree, isDirectory, listNames, readJson } from './files.js';
import { BIDI_CONTROLS, BIDI_PROBLEM } from './text.js';

/** Everything a client folder may hold at its top level. Anything else is a mistake, and refused. */
export const CLIENT_FOLDER_ENTRIES = [
  'README.md',
  'labels',
  'logo',
  'manifest.yaml',
  'modules.json',
  'settings.json',
  'theme.json',
  // Designed, not built (docs/design/release-and-client-copies.md §2): owned by later slices.
  'code',
  'migrations',
] as const;

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Text shown to people: one line, no markup. */
const text = z
  .string()
  .trim()
  .min(1, 'must not be empty')
  .max(80, 'must be at most 80 characters')
  .regex(/^[^<>\p{Cc}]+$/u, 'must be one line of plain text')
  .refine((value) => !BIDI_CONTROLS.test(value), BIDI_PROBLEM);

const bilingual = z.strictObject({ en: text, ar: text });

const settingsSchema = z.strictObject({
  schemaVersion: z.literal(1),
  client: z
    .strictObject({
      slug: z
        .string()
        .max(63, 'must be at most 63 characters')
        .regex(SLUG, 'must be lower-case letters, digits and single hyphens'),
      displayName: bilingual,
    })
    .optional(),
  product: z
    .strictObject({
      family: text.optional(),
      descriptor: bilingual.optional(),
    })
    .optional(),
});

const modulesSchema = z.strictObject({
  schemaVersion: z.literal(1),
  disabled: z
    .array(z.string().regex(SLUG, 'must be a module name such as "quality"'))
    .refine((names) => new Set(names).size === names.length, 'names a module twice'),
});

export interface Bilingual {
  readonly en: string;
  readonly ar: string;
}

export interface ClientSettings {
  /** Null in the master: the installation has no client name. */
  readonly client: { readonly slug: string; readonly displayName: Bilingual } | null;
  /** Overrides of the product name; absent parts keep the built-in name. */
  readonly product: { readonly family?: string; readonly descriptor?: Bilingual };
  /** Modules to switch off. The module registry validates the names and does the switching. */
  readonly disabledModules: readonly string[];
}

/** Reads `settings.json` and `modules.json`, collecting problems instead of throwing. */
export function readSettings(dir: string, issues: ClientConfigIssue[]): ClientSettings {
  checkTree(dir, issues);
  for (const name of listNames(dir)) {
    if (!(CLIENT_FOLDER_ENTRIES as readonly string[]).includes(name)) {
      issues.push({ file: name, problem: 'is not a file the client folder can hold' });
    }
  }
  const settings = readJson(dir, 'settings.json', settingsSchema, issues);
  const modules = readJson(dir, 'modules.json', modulesSchema, issues);
  const product = settings?.product ?? {};
  return {
    client: settings?.client ?? null,
    product: {
      ...(product.family === undefined ? {} : { family: product.family }),
      ...(product.descriptor === undefined ? {} : { descriptor: product.descriptor }),
    },
    disabledModules: modules?.disabled ?? [],
  };
}

/**
 * Settings and switched-off modules of the client folder at `dir`. Read once, at startup.
 * An empty folder is the master's behaviour. Throws {@link ClientConfigError}.
 */
export function loadClientSettings(dir: string): ClientSettings {
  if (!isDirectory(dir)) {
    throw new ClientConfigError([{ file: '.', problem: 'the client folder does not exist' }], dir);
  }
  const issues: ClientConfigIssue[] = [];
  const settings = readSettings(realpathSync(dir), issues);
  if (issues.length > 0) throw new ClientConfigError(issues, dir);
  return settings;
}
