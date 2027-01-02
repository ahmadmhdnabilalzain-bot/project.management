import { describe, expect, it } from 'vitest';
import { KEPT_NAME_LISTS, NameLists } from './person-names.js';

const asker = (userId: string, tenantId = 't1') => ({ tenantId, userId });

describe('NameLists', () => {
  it('keeps the list of each asker while another asks with other names', () => {
    const lists = new NameLists();
    const first = lists.keep(asker('a'), ['Sara', 'Omar']);
    const second = lists.keep(asker('b'), ['Sara']);

    expect(lists.keep(asker('a'), ['Sara', 'Omar'])).toBe(first);
    expect(lists.keep(asker('b'), ['Sara'])).toBe(second);
  });

  it('keeps the list when the same names come in another order', () => {
    const lists = new NameLists();
    const first = lists.keep(asker('a'), ['Sara', 'Omar']);

    expect(lists.keep(asker('a'), ['Omar', 'Sara'])).toBe(first);
  });

  it('answers with the new list when a name is added', () => {
    const lists = new NameLists();
    lists.keep(asker('a'), ['Sara']);

    expect(lists.keep(asker('a'), ['Sara', 'Omar'])).toEqual(['Omar', 'Sara']);
  });

  it('keeps the same user of two tenants apart', () => {
    const lists = new NameLists();
    const first = lists.keep(asker('a', 't1'), ['Sara']);
    lists.keep(asker('a', 't2'), ['Omar']);

    expect(lists.keep(asker('a', 't1'), ['Sara'])).toBe(first);
  });

  it('drops the list not asked for longest once it is full', () => {
    const lists = new NameLists();
    const used = lists.keep(asker('used'), ['Sara']);
    const idle = lists.keep(asker('idle'), ['Omar']);
    for (let at = 0; at < KEPT_NAME_LISTS - 2; at += 1) lists.keep(asker(String(at)), []);
    lists.keep(asker('used'), ['Sara']);
    lists.keep(asker('new'), []);

    expect(lists.keep(asker('used'), ['Sara'])).toBe(used);
    expect(lists.keep(asker('idle'), ['Omar'])).not.toBe(idle);
  });
});
