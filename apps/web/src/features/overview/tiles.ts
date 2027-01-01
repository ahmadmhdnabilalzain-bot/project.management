/** Which figures each side is given, and what the areas of the demo showcase add to them. */
import type { ProjectDetail } from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { loadShowcaseTiles } from 'virtual:showcase';
import { useFormatters } from '../../i18n/use-formatters';
import { useLanguage } from '../../i18n/use-language';
import { useIsModuleEnabled } from '../../shell/module-switches';
import { useSignedInUser } from '../auth/session-context';
import type { Figure } from './figures';
import type { Side } from './side';

/**
 * The tiles of each side, in the order of the questions it asks. `<area>.<id>` is a showcase tile,
 * there in the demo build only; what is not there gives its place to the next.
 */
const TILES: Readonly<Record<Side, readonly string[]>> = {
  developer: [
    'money.decisions',
    'waiting',
    'handover',
    'authority.inspections',
    'money.claims',
    'systems.systems',
    'communication.meeting',
    'people.workforce',
    'quality-safety.safety',
    'late',
    'review',
  ],
  consultant: [
    'waiting',
    'handover',
    'systems.systems',
    'quality-safety.inspections',
    'communication.checks',
    'late',
    'authority.inspections',
    'site.report',
    'communication.rfis',
    'review',
    'drawings',
    'progress',
  ],
  contractor: [
    'returned',
    'due',
    'handover',
    'money.claims',
    'communication.rfis',
    'site.blocked',
    'people.expiring',
    'materials.deliveries',
    'communication.actions',
    'waiting',
    'late',
    'progress',
    'drawings',
  ],
};
const STANDS_FOR: Readonly<Record<string, string>> = {
  'site.progress': 'progress',
  'site.completion': 'handover',
};
/** More than this is a wall of numbers, not a front page. */
const MOST_TILES = 8;
/** The figures that matter most to each side: they stand large, where they are known. */
export const EXHIBITS: Readonly<Record<Side, readonly string[]>> = {
  developer: ['progress', 'late', 'handover'],
  consultant: ['waiting', 'progress', 'late'],
  contractor: ['returned', 'due', 'progress'],
};
export const chosenTiles = (side: Side, figures: readonly Figure[]): readonly Figure[] => {
  // In the demo, the figures of the site area stand for the product's own, so that the home page
  // and the programme never give two numbers for one fact.
  const stand = figures.flatMap((figure) => {
    const own = STANDS_FOR[figure.id];
    return own ? [own] : [];
  });
  const shown = figures
    .filter((figure) => !stand.includes(figure.id))
    .map((figure) => ({ ...figure, id: STANDS_FOR[figure.id] ?? figure.id }));
  const large = EXHIBITS[side].flatMap((id) => shown.filter((figure) => figure.id === id));
  const rows = TILES[side]
    .filter((id) => !EXHIBITS[side].includes(id))
    .flatMap((id) => shown.filter((figure) => figure.id === id));
  return [...large, ...rows.slice(0, MOST_TILES)];
};

/** The showcase's figures; loaded after the page is up, and none outside the demo build. */
export function useShowcaseFigures(project: ProjectDetail): readonly Figure[] {
  const user = useSignedInUser();
  const language = useLanguage();
  const format = useFormatters();
  const isEnabled = useIsModuleEnabled();
  const { projectId, partyType, organisationId } = project;
  const companyName = user.organisations.find((one) => one.organisationId === organisationId)?.name;
  const loaded = useQuery({
    queryKey: ['showcase-tiles', projectId, partyType, companyName],
    queryFn: () => loadShowcaseTiles(partyType, companyName),
  });
  return (loaded.data ?? [])
    .filter((tile) => isEnabled(tile.moduleId))
    .map((tile) => ({
      id: tile.key,
      label: tile.title[language],
      value: format.number(tile.value),
      ...(tile.second
        ? { aside: `${format.number(tile.second.value)} ${tile.second.label[language]}` }
        : {}),
      note: tile.line[language],
      // The count itself is a plain fact; what is wrong is the figure beside it.
      isAlert: tile.tone === 'danger' && !tile.second,
      isAsideAlert: tile.tone === 'danger' && tile.second !== undefined,
      to: {
        path: `/projects/${encodeURIComponent(projectId)}/${tile.path}`,
      },
    }));
}
