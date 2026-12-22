/**
 * Applies the client folder (`client/`, L-059) to the web build. It changes what existing files
 * say when they are loaded (label files, `brand.ts`'s data file, the stylesheet, index.html),
 * so no page knows about clients. An empty folder changes nothing.
 *
 * The folder is read once, when the build or the dev server starts. Tests do not use it.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import {
  loadClientBranding,
  mergeLabels,
  readThemes,
  themeCss,
  type ClientBranding,
  type Labels,
  type LabelTree,
  type LogoVariant,
  type MasterBranding,
} from '@pm/client-config';
import type { Plugin } from 'vite';

const WEB = resolve(import.meta.dirname, '..');
const SRC = join(WEB, 'src');
export const DEFAULT_CLIENT_DIR = resolve(WEB, '..', '..', 'client');
const BRAND_DATA = join(SRC, 'config', 'client-brand.json');
const STYLESHEET = join(SRC, 'styles', 'index.css');
const LOCALES = join(SRC, 'locales') + sep;
/** Where the client's logo files are served from. */
const LOGO_URL = '/brand/client/';
const MIME = { png: 'image/png', svg: 'image/svg+xml' } as const;

function readMasterLabels(): Labels {
  const read = (language: 'en' | 'ar'): Record<string, LabelTree> =>
    Object.fromEntries(
      readdirSync(join(LOCALES, language)).map((name) => [
        name.replace(/\.json$/, ''),
        JSON.parse(readFileSync(join(LOCALES, language, name), 'utf8')) as LabelTree,
      ]),
    );
  return { en: read('en'), ar: read('ar') };
}

export function masterBranding(): MasterBranding {
  return {
    labels: readMasterLabels(),
    tokensCss: readFileSync(join(SRC, 'styles', 'tokens.css'), 'utf8'),
  };
}

const logoName = (branding: ClientBranding, variant: LogoVariant): string | undefined => {
  const logo = branding.logo?.[variant];
  return logo === undefined ? undefined : `${variant}.${logo.extension}`;
};

/** The contents of `src/config/client-brand.json` for this client. */
function brandData(branding: ClientBranding): Record<string, unknown> {
  const light = logoName(branding, 'logo-light');
  const dark = logoName(branding, 'logo-dark');
  return {
    ...branding.product,
    ...(light === undefined ? {} : { wordmarkInk: LOGO_URL + light }),
    ...(dark === undefined ? {} : { wordmarkPaper: LOGO_URL + dark }),
  };
}

function applyToHtml(html: string, branding: ClientBranding, tokensCss: string): string {
  let out = html;
  const { family, descriptor } = branding.product;
  if (family !== undefined || descriptor !== undefined) {
    out = out.replace(/<title>(.*?) - (.*?)<\/title>/, (_, builtInFamily, builtInDescriptor) => {
      const title = `${family ?? String(builtInFamily)} - ${descriptor?.en ?? String(builtInDescriptor)}`;
      return `<title>${title.replaceAll('&', '&amp;')}</title>`;
    });
  }
  // The browser chrome colour follows the canvas token in both themes.
  const builtIn = readThemes(tokensCss);
  const themed = readThemes(tokensCss, branding.theme);
  for (const theme of ['light', 'dark'] as const) {
    const [from, to] = [builtIn[theme]['canvas'], themed[theme]['canvas']];
    if (from !== undefined && to !== undefined && from !== to) {
      out = out.replaceAll(`data-${theme}="${from}"`, `data-${theme}="${to}"`);
      if (theme === 'light') out = out.replace(`content="${from}"`, `content="${to}"`);
    }
  }
  return out;
}

export function clientFolder(
  dir: string = process.env['CLIENT_DIR'] ?? DEFAULT_CLIENT_DIR,
): Plugin {
  let loaded: { branding: ClientBranding; master: MasterBranding } | undefined;
  const state = (): { branding: ClientBranding; master: MasterBranding } => {
    if (loaded === undefined) {
      const master = masterBranding();
      loaded = { branding: loadClientBranding(dir, master), master };
    }
    return loaded;
  };
  const logoFiles = (): [string, string, 'png' | 'svg'][] =>
    Object.entries(state().branding.logo ?? {}).map(([variant, { file, extension }]) => [
      `${variant}.${extension}`,
      join(dir, file),
      extension,
    ]);

  return {
    name: 'pm-client-folder',
    enforce: 'pre',
    apply: (_config, { mode }) => mode !== 'test',
    buildStart() {
      state();
    },
    load(id) {
      const path = resolve(id.split('?')[0] ?? id);
      if (path === BRAND_DATA) return JSON.stringify(brandData(state().branding));
      if (!path.startsWith(LOCALES)) return undefined;
      const match = /^(en|ar)[\\/]([^\\/]+)\.json$/.exec(path.slice(LOCALES.length));
      if (match === null) return undefined;
      const [language, namespace] = [match[1] as 'en' | 'ar', match[2] ?? ''];
      const own = state().branding.labels[language][namespace];
      const builtIn = state().master.labels[language][namespace];
      return own === undefined || builtIn === undefined
        ? undefined
        : JSON.stringify(mergeLabels(builtIn, own));
    },
    transform(code, id) {
      if (resolve(id.split('?')[0] ?? id) !== STYLESHEET) return undefined;
      const css = themeCss(state().branding.theme);
      return css === '' ? undefined : { code: `${code}\n${css}`, map: null };
    },
    transformIndexHtml(html) {
      return applyToHtml(html, state().branding, state().master.tokensCss);
    },
    generateBundle() {
      for (const [name, path] of logoFiles()) {
        this.emitFile({
          type: 'asset',
          fileName: `${LOGO_URL.slice(1)}${name}`,
          source: readFileSync(path),
        });
      }
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const found = logoFiles().find(([name]) => request.url === LOGO_URL + name);
        if (found === undefined) {
          next();
          return;
        }
        response.setHeader('Content-Type', MIME[found[2]]);
        response.end(readFileSync(found[1]));
      });
    },
  };
}
