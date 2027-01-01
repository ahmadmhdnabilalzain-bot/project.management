import { readFile } from 'node:fs/promises';
import { isCompanyOnlyRole, ROLE_IDS } from '@pm/policy';
import { describe, expect, it } from 'vitest';

/** The set-up screens name the roles a seat can hold; the policy says which those are. */
describe.each(['en', 'ar'])('the words for project roles (%s)', (language) => {
  it('name every role a seat can hold', async () => {
    const words = JSON.parse(
      await readFile(
        new URL(`../../web/src/locales/${language}/setup.json`, import.meta.url),
        'utf8',
      ),
    ) as { seatRoles: Record<string, string> };
    const seatRoles = ROLE_IDS.filter(
      (role) => !isCompanyOnlyRole(role) && role !== 'platform_administrator',
    );

    expect(Object.keys(words.seatRoles).sort()).toEqual([...seatRoles].sort());
  });
});
