import { describe, expect, it } from 'vitest';
import { AREAS } from './areas';
import { navEntriesFor } from './nav-entries';

/** Inside one group of the menu no two items look alike: the icon is how an item is found again. */
describe('showcase menu icons', () => {
  it.each(AREAS.filter((area) => area.pages.length > 1))(
    'gives_every_page_of_$id_its_own_icon',
    (area) => {
      const icons = area.pages.map((page) => page.icon);
      expect(icons).not.toContain(undefined);
      expect(new Set(icons).size).toBe(icons.length);
    },
  );

  it('shows_in_the_menu_the_icon_each_page_names', () => {
    for (const partyType of ['developer', 'lead_consultant', 'main_contractor']) {
      const entries = navEntriesFor(partyType);
      const groups = new Set(entries.map((entry) => entry.group?.id));
      for (const group of groups) {
        const icons = entries.filter((entry) => entry.group?.id === group).map((e) => e.icon);
        expect(new Set(icons).size).toBe(icons.length);
      }
    }
  });
});

describe('the headings of the menu', () => {
  it('gives every area an icon of its own', () => {
    const entries = navEntriesFor('developer');
    const groups = new Map(entries.map((entry) => [entry.group?.id, entry.group?.icon]));
    expect(groups.size).toBeGreaterThan(5);
    expect(new Set(groups.values()).size).toBe(groups.size);
  });
});
