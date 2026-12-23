/**
 * A material received on site is shown by the picture of the materials library, where one fits, with
 * the source that `pictures/SOURCES.md` gives for it. A fault keeps its drawn sketch.
 */
const BY_MATERIAL: Readonly<Record<string, { name: string; source: string | null }>> = {
  'Reinforcement steel, B500B': { name: 'rebar', source: null },
  'Reinforcement steel, grade B500B': { name: 'rebar', source: null },
  'uPVC drainage pipes and fittings': { name: 'pipes-plastic', source: 'polyhaven.com, CC0' },
  'PVC conduit and boxes': { name: 'cable-fittings', source: 'polyhaven.com, CC0' },
  'Galvanised duct sections': { name: 'air-duct', source: 'polyhaven.com, CC0' },
  'Glazed facade units': { name: 'glass-curtain-wall', source: 'ambientcg.com, CC0' },
  'Cement and masonry sand': { name: 'cement', source: 'polyhaven.com, CC0' },
  'Porcelain floor tiles 600 x 600': { name: 'porcelain-grey', source: 'ambientcg.com, CC0' },
  'Porcelain floor tiles, second batch': { name: 'porcelain-grey', source: 'ambientcg.com, CC0' },
  'Sprinkler pipes and fittings': { name: 'sprinkler', source: null },
  'Main distribution board sections': { name: 'panel-board', source: 'polyhaven.com, CC0' },
  'Chilled water pipe DN100': { name: 'pipes-chilled-water', source: 'polyhaven.com, CC0' },
};

export const libraryPicture = (material: string | null) =>
  material === null ? undefined : BY_MATERIAL[material];
