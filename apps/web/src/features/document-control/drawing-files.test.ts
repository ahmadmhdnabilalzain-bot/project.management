import { describe, expect, it } from 'vitest';
import { groupFiles, titleField } from './drawing-files';

const file = (name: string) => new File(['x'], name);
const names = (files: readonly File[]) => files.map((f) => f.name);

describe('the files chosen for new drawings', () => {
  it('puts a PDF and a DXF of one name on one drawing, the DXF first', () => {
    const { groups } = groupFiles([file('A-101.pdf'), file('a-101.DXF'), file('A-102.pdf')], true);

    expect(groups.map((g) => [g.stem, names(g.files)])).toEqual([
      ['A-101', ['a-101.DXF', 'A-101.pdf']],
      ['A-102', ['A-102.pdf']],
    ]);
  });

  it('refuses another kind of file by name, and a DXF where none are converted', () => {
    const { groups, refused } = groupFiles([file('plan.dwg'), file('plan.dxf')], false);

    expect(groups).toEqual([]);
    expect(refused.map((r) => [r.file.name, r.why])).toEqual([
      ['plan.dwg', 'type'],
      ['plan.dxf', 'dxf-off'],
    ]);
  });

  it('files a title under its language', () => {
    expect(titleField('مخطط الطابق')).toEqual({ titleAr: 'مخطط الطابق' });
    expect(titleField('Ground floor')).toEqual({ titleEn: 'Ground floor' });
  });
});
