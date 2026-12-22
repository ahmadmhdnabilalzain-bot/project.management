import { z } from 'zod';
import { contrastFailures, hueFailures } from './contrast.js';
import type { ClientConfigIssue } from './errors.js';
import { readJson } from './files.js';
import { isHex, readThemes, THEMES, type ThemeOverrides } from './tokens.js';

const colours = z.record(
  z.string(),
  z.string().refine(isHex, 'must be a colour written as #rrggbb'),
);
const themeSchema = z.strictObject({
  schemaVersion: z.literal(1),
  light: colours.optional(),
  dark: colours.optional(),
});

/** The client's colours, checked against the master's tokens and the contrast rules. */
export function readTheme(
  dir: string,
  tokensCss: string,
  issues: ClientConfigIssue[],
): ThemeOverrides {
  const file = 'theme.json';
  const theme = readJson(dir, file, themeSchema, issues);
  if (theme === undefined) return {};
  const builtIn = readThemes(tokensCss);
  let known = true;
  for (const name of THEMES) {
    for (const token of Object.keys(theme[name] ?? {})) {
      if (!Object.hasOwn(builtIn[name], token)) {
        known = false;
        issues.push({ file, key: `${name}.${token}`, problem: 'the theme has no such colour' });
      }
    }
  }
  const overrides: ThemeOverrides = {
    ...(theme.light === undefined ? {} : { light: theme.light }),
    ...(theme.dark === undefined ? {} : { dark: theme.dark }),
  };
  if (known) {
    const themed = readThemes(tokensCss, overrides);
    for (const problem of [...contrastFailures(themed), ...hueFailures(themed)]) {
      issues.push({ file, problem });
    }
  }
  return overrides;
}
