import { lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { ClientConfigError, type ClientConfigIssue } from './errors.js';
import { isDirectory } from './files.js';
import { readLabels, type Labels } from './labels.js';
import { readLogo, type ClientLogo } from './logo.js';
import { readSettings, type ClientSettings } from './settings.js';
import { readTheme } from './theme.js';
import type { ThemeOverrides } from './tokens.js';

/** A file where a folder is expected would otherwise be skipped in silence. */
function checkFolders(dir: string, issues: ClientConfigIssue[]): void {
  for (const folder of ['labels', 'labels/en', 'labels/ar', 'logo']) {
    const found = lstatSync(join(dir, folder), { throwIfNoEntry: false });
    if (found?.isFile() === true) {
      issues.push({ file: folder, problem: 'is a file, where a folder is expected' });
    }
  }
}

/** What the master product ships, against which a client's labels and colours are checked. */
export interface MasterBranding {
  readonly labels: Labels;
  /** The text of `apps/web/src/styles/tokens.css`. */
  readonly tokensCss: string;
}

export interface ClientBranding extends ClientSettings {
  readonly labels: Labels;
  readonly theme: ThemeOverrides;
  readonly logo: ClientLogo | null;
}

/**
 * The whole client folder, for everything that shows the client's words and colours: the web
 * build today, documents and e-mails later. Throws {@link ClientConfigError} with every problem.
 */
export function loadClientBranding(dir: string, master: MasterBranding): ClientBranding {
  if (!isDirectory(dir)) {
    throw new ClientConfigError([{ file: '.', problem: 'the client folder does not exist' }], dir);
  }
  const issues: ClientConfigIssue[] = [];
  const root = realpathSync(dir);
  const settings = readSettings(root, issues);
  checkFolders(root, issues);
  const branding: ClientBranding = {
    ...settings,
    labels: readLabels(root, master.labels, issues),
    theme: readTheme(root, master.tokensCss, issues),
    logo: readLogo(root, issues),
  };
  if (issues.length > 0) throw new ClientConfigError(issues, dir);
  return branding;
}
