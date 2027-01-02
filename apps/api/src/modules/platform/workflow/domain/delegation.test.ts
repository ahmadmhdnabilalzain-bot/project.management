import { describe, expect, it } from 'vitest';
import { actingForOf, delegatesOf } from './delegation.js';
import { definition, serial, step } from './fixtures.js';
import { resolveActorRef } from './rules.js';
import { decide, start } from './testing.js';

const link = (from: string, to: string) => ({ from, to });

describe('delegation chains', () => {
  it('follows at most three hops', () => {
    const chain = [link('a', 'b'), link('b', 'c'), link('c', 'd'), link('d', 'e')];

    expect(delegatesOf(chain, 'a')).toEqual(['b', 'c', 'd']);
  });

  it('ends a loop where it meets itself', () => {
    expect(delegatesOf([link('a', 'b'), link('b', 'a')], 'a')).toEqual(['b']);
  });

  it('lets nobody who is barred pass a step on, at any place in the chain', () => {
    const through = [link('boss', 'maker'), link('maker', 'friend')];
    const barred = (id: string): boolean => id === 'maker';

    expect(actingForOf(through, ['boss'], 'friend', barred)).toBeNull();
    expect(delegatesOf(through, 'boss', barred)).toEqual([]);
  });

  it('acts for a candidate who is not barred when there is a choice', () => {
    const links = [link('maker', 'deputy'), link('boss', 'deputy')];

    expect(actingForOf(links, ['maker', 'boss'], 'deputy', (id) => id === 'maker')).toBe('boss');
  });

  it('names whom a delegate acts for, and nobody for an assignee', () => {
    const links = [link('boss', 'deputy'), link('other', 'boss')];

    expect(actingForOf(links, ['boss'], 'deputy')).toBe('boss');
    expect(actingForOf(links, ['boss'], 'boss')).toBeNull();
    expect(actingForOf(links, ['boss'], 'stranger')).toBeNull();
  });
});

describe('a decision for somebody else', () => {
  const reviewed = definition(serial(step('review')));

  it('records whom it was for', async () => {
    const opened = (await start(reviewed)).state;

    const { state } = await decide(opened, reviewed, 'review', {
      actorId: 'deputy',
      actingForId: 'reviewer',
    });

    expect(state.decisions[0]).toMatchObject({ actorId: 'deputy', actingForId: 'reviewer' });
  });

  it('names both people as the actor of the step, for the rules of later steps', async () => {
    const opened = (await start(reviewed)).state;

    const { state } = await decide(opened, reviewed, 'review', {
      actorId: 'deputy',
      actingForId: 'reviewer',
    });

    expect(resolveActorRef(state, 'step:review.actor')).toEqual(['deputy', 'reviewer']);
  });

  it('is refused when either of the two is barred by maker-checker', async () => {
    const checked = definition(
      serial(step('review', { constraints: { actorNot: ['instance.submitter'] } })),
    );
    const opened = (await start(checked, { candidates: { review: ['reviewer', 'author'] } })).state;

    for (const who of [
      { actorId: 'author', actingForId: 'reviewer' },
      { actorId: 'deputy', actingForId: 'author' },
    ]) {
      await expect(decide(opened, checked, 'review', who)).rejects.toMatchObject({
        rule: 'SEGREGATION_OF_DUTIES',
      });
    }
  });

  it('is refused for a person who is not a candidate themselves', async () => {
    const opened = (await start(reviewed)).state;

    await expect(
      decide(opened, reviewed, 'review', { actorId: 'deputy', actingForId: 'somebody' }),
    ).rejects.toMatchObject({ rule: 'NOT_ASSIGNEE' });
  });

  it('counts the person acted for as having acted, in a group with distinct actors', async () => {
    const both = definition([
      { group: { key: 'both', join: 'all', steps: [step('a'), step('b')] } },
    ]);
    const opened = (await start(both, { candidates: { a: ['one', 'two'], b: ['one', 'two'] } }))
      .state;
    const first = (await decide(opened, both, 'a', { actorId: 'deputy', actingForId: 'one' }))
      .state;

    await expect(decide(first, both, 'b', { actorId: 'one' })).rejects.toMatchObject({
      rule: 'SEGREGATION_OF_DUTIES',
    });
  });
});
