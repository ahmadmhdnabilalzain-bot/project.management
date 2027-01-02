import { describe, expect, it } from 'vitest';
import { routeEntry } from './route-entry';

describe('the routes of a company’s papers', () => {
  it.each(routeEntry.map((entry) => [entry.path, entry] as const))(
    'loads_the_page_of_%s',
    async (path, entry) => {
      const lazy = await entry.load();

      expect(lazy.options.id).toBe(path);
    },
  );
});
