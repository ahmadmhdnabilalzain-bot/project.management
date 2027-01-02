import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { OPEN_SCREENS, SIGNED_IN_SCREENS } from './routes';

describe('the screens', () => {
  it('each say whether they are behind the sign-in, so that a new one cannot be forgotten', () => {
    const app = fileURLToPath(new URL('../../app', import.meta.url));
    const screens = readdirSync(app, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.tsx') && !file.endsWith('_layout.tsx'))
      .map((file) => file.replaceAll('\\', '/').slice(0, -'.tsx'.length));

    expect(screens.sort()).toEqual([...SIGNED_IN_SCREENS, ...OPEN_SCREENS].sort());
  });
});
