import { describe, expect, it } from 'vitest';
import { AREAS } from './areas';
import { variationViews } from './money/access';
import { loadMoney } from './money/data';
import { tilesFor, type LoadedTile } from './tiles';
import { viewerFor } from './viewer';

/** Every `tile.ts` of an area that is in this copy, and what each party is told. */
const FILES = import.meta.glob<unknown>('./*/tile.ts', { import: 'tiles' });
const SEATS = ['developer', 'lead_consultant', 'main_contractor'] as const;

async function read(partyType: string): Promise<readonly LoadedTile[]> {
  const viewer = viewerFor(partyType, undefined);
  if (!viewer) throw new Error('No viewer');
  return tilesFor(viewer);
}

const words = (tiles: readonly LoadedTile[]) => JSON.stringify(tiles);

describe('showcase tiles', () => {
  it('every_area_that_is_here_tells_at_least_one_party_something', async () => {
    const said = (await Promise.all(SEATS.map(read))).flat();
    for (const area of AREAS.filter((one) => `./${one.id}/tile.ts` in FILES)) {
      expect(said.filter((tile) => tile.key.startsWith(`${area.id}.`))).not.toEqual([]);
    }
  });

  it('gives_the_developer_the_claims_by_status_without_an_amount', async () => {
    const tiles = await read('developer');
    const claims = tiles.find((tile) => tile.key === 'money.claims');
    expect(claims?.path).toBe('preview/money/claims');
    expect(claims?.value).toBeGreaterThan(0);
    expect(words(tiles)).not.toMatch(/AED|درهم|\d{1,3},\d{3}/);
  });

  it('tells_only_the_developer_how_many_variations_wait_for_its_decision', async () => {
    const decisions = (await read('developer')).find((tile) => tile.key === 'money.decisions');
    expect(decisions?.path).toBe('preview/money/variations');
    // The same number as on the page of the variations and in the budget.
    const viewer = viewerFor('developer', undefined);
    if (!viewer) throw new Error('No viewer');
    const waiting = variationViews(viewer, await loadMoney(viewer)).filter(
      (one) => one.status === 'awaiting_owner',
    );
    expect(decisions?.value).toBe(waiting.length);
    expect(waiting).not.toEqual([]);
    for (const seat of ['lead_consultant', 'main_contractor']) {
      expect((await read(seat)).map((tile) => tile.key)).not.toContain('money.decisions');
    }
  });

  it('leaves_out_a_tile_whose_page_is_not_there', async () => {
    const viewer = viewerFor('developer', undefined);
    if (!viewer) throw new Error('No viewer');
    expect(await tilesFor(viewer, [])).toEqual([]);
  });
});
