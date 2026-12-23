/** The showcase's entries of the side menu: one group per area, one entry per page. */
import { partyTypeSchema } from '@pm/contracts';
import type { NavEntry } from '../../shell/nav-registry';
import { AREAS, pagesFor } from './areas';
import type { Area } from './define-area';
import { MENU_ICONS, type MenuIconName } from './menu-icons';
import { sideOf } from './party';

/** The heading of each area has an icon of its own; an area not listed keeps the one it declares. */
const HEADING_ICONS: Readonly<Partial<Record<string, MenuIconName>>> = {
  stages: 'overview',
  systems: 'link',
  people: 'team',
  authority: 'gavel',
  'quality-safety': 'shield',
  materials: 'boxes',
  site: 'crane',
  communication: 'send',
  chat: 'question',
  money: 'coins',
};

export function navEntriesFor(partyType: string, areas: readonly Area[] = AREAS): NavEntry[] {
  const parsed = partyTypeSchema.safeParse(partyType);
  if (!parsed.success) return [];
  const party = { side: sideOf(parsed.data), partyType: parsed.data };
  const headingIcon = (area: Area) => {
    const name = HEADING_ICONS[area.id];
    return name ? MENU_ICONS[name] : area.icon;
  };
  return areas.flatMap((area) =>
    pagesFor(area, party).map((page, index): NavEntry => ({
      id: `showcase.${area.id}.${page.slug}`,
      moduleId: area.moduleId,
      group: {
        id: `showcase.${area.id}`,
        order: area.order,
        label: area.title,
        icon: headingIcon(area),
      },
      label: page.title,
      icon: page.icon ? MENU_ICONS[page.icon] : area.icon,
      scope: 'project',
      to: `/projects/$projectId/preview/${area.id}/${page.slug}`,
      order: index,
      ...(area.replaces === undefined ? {} : { replaces: area.replaces }),
    })),
  );
}
