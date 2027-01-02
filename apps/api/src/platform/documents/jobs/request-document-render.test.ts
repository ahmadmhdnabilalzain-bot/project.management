import { describe, expect, it } from 'vitest';
import { withImages } from './request-document-render.js';

const PICTURE = Buffer.from([1, 2, 3]).toString('base64');
const BYTES = new Uint8Array([1, 2, 3]);

describe('the pictures of a render snapshot', () => {
  it('go back under the field that holds them', () => {
    expect(withImages({ title: 'A' }, { seal: PICTURE })).toEqual({ title: 'A', seal: BYTES });
  });

  it('go back inside a field, and keep what stands beside them', () => {
    const data = { stamp: { name: 'Consultant' }, title: 'A' };

    expect(withImages(data, { 'stamp.image': PICTURE })).toEqual({
      stamp: { name: 'Consultant', image: BYTES },
      title: 'A',
    });
    expect(data).toEqual({ stamp: { name: 'Consultant' }, title: 'A' });
  });

  it('leave the data as it is when there are none', () => {
    const data = { title: 'A' };

    expect(withImages(data, {})).toBe(data);
  });
});
