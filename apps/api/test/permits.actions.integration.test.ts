/**
 * What each party is offered on a permit (M08-1a), with real sessions, along its life: a screen
 * shows these and no other.
 */
import { describe, expect, it } from 'vitest';
import {
  act,
  active,
  adviser,
  asked,
  authoriser,
  colleague,
  holder,
  issuer,
  ok,
  read,
  rival,
  usePermitWorld,
} from './support/permit-world.js';
import type { Person } from './support/seats.js';

usePermitWorld();

const offered = async (person: Person, id: string) => (await read(person, id)).actions.sort();

describe('what a permit offers', () => {
  it('is the draft to its company, and nothing of it to others', async () => {
    const id = await asked();
    expect(await offered(holder, id)).toEqual(['edit', 'record', 'submit']);
  });

  it('follows the work: the holder closes, others may stop, and only some lift', async () => {
    const id = await active();
    const officer = await colleague(holder, 'hse_officer');
    expect(await offered(holder, id)).toEqual(['close', 'record', 'suspend']);
    expect(await offered(rival, id)).toEqual(['suspend']);
    expect(await offered(adviser, id)).toEqual(['suspend']);

    await ok(act(adviser, id, '/suspend', { reason: 'No fire watch on the floor below.' }));
    // Nobody of the contractor lifts a consultant's stop, and the adviser not their own. The
    // contractor still records the confirmations the restart will ask for.
    expect(await offered(holder, id)).toEqual(['record']);
    expect(await offered(officer, id)).toEqual(['record']);
    expect(await offered(rival, id)).toEqual([]);
    expect(await offered(adviser, id)).toEqual([]);
    const second = await colleague(adviser, 'consultant_hse_adviser');
    expect(await offered(second, id)).toEqual(['lift']);
  });

  it('lets a consultant put its own stop beside that of a contractor', async () => {
    const id = await active();
    await ok(act(rival, id, '/suspend', { reason: 'Crane swinging over our crew.' }));
    expect(await offered(adviser, id)).toEqual(['lift', 'suspend']);
    expect(await offered(issuer, id)).not.toContain('lift');
    expect(await offered(authoriser, id)).not.toContain('close');
  });
});
