import { describe, expect, it } from 'vitest';
import { area } from './_example/area';
import { linkedTo } from './ui/linked-records';
import { viewerFor } from './viewer';

const words = (text: string) => ({ en: text, ar: text });
const edges = [
  {
    from: { ref: '_example/items/1', title: words('item') },
    to: { ref: '_example/costs/1', title: words('cost') },
  },
  {
    from: { ref: '_example/items/2', title: words('other item') },
    to: { ref: '_example/items/1', title: words('item') },
  },
];
const titles = (partyType: string, ref: string) => {
  const viewer = viewerFor(partyType, undefined);
  return viewer && linkedTo(ref, edges, viewer, [area]).map((record) => record.title.en);
};

describe('linked records', () => {
  it('shows_both_directions', () => {
    expect(titles('main_contractor', '_example/items/1')).toEqual(['cost', 'other item']);
  });

  it('leaves_out_a_record_on_a_page_the_party_may_not_open', () => {
    expect(titles('lead_consultant', '_example/items/1')).toEqual(['other item']);
  });
});
