import { ClientConfigError, type ClientConfigIssue } from './errors.js';
import { isDirectory } from './files.js';
import { readLabels, type Labels } from './labels.js';
import { readLogo, type ClientLogo } from './logo.js';
import { readSettings, type ClientSettings } from './settings.js';
import { readTheme } from './theme.js';
import type { ThemeOverrides } from './tokens.js';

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
  const branding: ClientBranding = {
    ...readSettings(dir, issues),
    labels: readLabels(dir, master.labels, issues),
    theme: readTheme(dir, master.tokensCss, issues),
    logo: readLogo(dir, issues),
  };
  if (issues.length > 0) throw new ClientConfigError(issues, dir);
  return branding;
}
