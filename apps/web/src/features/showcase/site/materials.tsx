/** Pictures of the materials the day's work used, from the free library of the showcase. */
import type { Report } from './data';
import type { Site } from './page';

const PICTURES = import.meta.glob<string>('../pictures/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
});

const BY_TRADE: Readonly<Record<string, string>> = {
  masonry: 'block-hollow',
  plaster: 'plaster-white',
  facade: 'glass-green',
  electrical: 'cable-fittings',
  elv: 'cable-fittings',
  plumbing: 'pipes-plastic',
  hvac: 'air-duct',
  fire: 'sprinkler',
  ceilings: 'ceiling-tile',
  waterproofing: 'membrane-bitumen',
};

export function Materials({ site, report }: { readonly site: Site; readonly report: Report }) {
  const { t, activities, nameIn } = site;
  const shown = new Map<string, string>();
  for (const row of report.work) {
    const activity = activities.find((a) => a.id === row.activity);
    const name = activity && BY_TRADE[activity.trade];
    if (activity && name && !shown.has(name)) shown.set(name, nameIn(activity));
  }
  if (shown.size === 0) return null;
  return (
    <section className="flex break-inside-avoid flex-col gap-1">
      <h2 className="border-b border-ink pb-1 text-sm font-medium">{t('report.materials')}</h2>
      <ul className="grid grid-cols-2 gap-2 py-1 sm:grid-cols-4">
        {[...shown].slice(0, 4).map(([name, work]) => (
          <li key={name}>
            <img
              src={PICTURES[`../pictures/${name}.webp`]}
              alt={work}
              width={800}
              height={600}
              loading="lazy"
              className="aspect-4/3 w-full rounded-control border border-card-line object-cover"
            />
            <p className="truncate text-xs text-text-muted">{work}</p>
          </li>
        ))}
      </ul>
      <p className="text-xs text-text-muted">{t('report.materialsNote')}</p>
    </section>
  );
}
