import { describe, expect, it } from 'vitest';
import { combine } from './read';

describe('what a DXF and a PDF of one drawing say together', () => {
  it('fills from either, and takes neither where they disagree', () => {
    expect(
      combine([
        { source: 'dxf', values: { number: 'A-101', revision: 'A' } },
        { source: 'pdf', values: { number: 'A-101', revision: 'B', scale: '1:50' } },
      ]),
    ).toEqual({ values: { number: 'A-101', scale: '1:50' }, from: ['dxf', 'pdf'] });
  });

  it('is nothing where nothing was found', () => {
    expect(combine([{ source: 'pdf', values: {}, paperMm: [841, 594] }])).toBeNull();
  });
});
