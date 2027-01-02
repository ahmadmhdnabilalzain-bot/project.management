import { describe, expect, it } from 'vitest';
import { groupFiles, titleField } from './drawing-files';

const file = (name: string) => new File(['x'], name);
const DXF_ONLY = { acceptsDxf: true, acceptsIfc: false };
const PDF_ONLY = { acceptsDxf: false, acceptsIfc: false };
const names = (files: readonly File[]) => files.map((f) => f.name);

describe('the files chosen for new drawings', () => {
  it('puts a PDF and a DXF of one name on one drawing, the DXF first', () => {
    const { groups } = groupFiles(
      [file('A-101.pdf'), file('a-101.DXF'), file('A-102.pdf')],
      DXF_ONLY,
    );

    expect(groups.map((g) => [g.stem, names(g.files)])).toEqual([
      ['A-101', ['a-101.DXF', 'A-101.pdf']],
      ['A-102', ['A-102.pdf']],
    ]);
  });

  it('refuses another kind of file by name, and a DXF where none are converted', () => {
    const { groups, refused } = groupFiles([file('plan.dwg'), file('plan.dxf')], PDF_ONLY);

    expect(groups).toEqual([]);
    expect(refused.map((r) => [r.file.name, r.why])).toEqual([
      ['plan.dwg', 'dwg'],
      ['plan.dxf', 'dxf-off'],
    ]);
  });

  it('gives a model and the sheets of its name groups of their own', () => {
    const { groups } = groupFiles([file('T-1.ifc'), file('T-1.pdf'), file('T-1.ifc.pdf')], {
      acceptsDxf: false,
      acceptsIfc: true,
    });

    expect(groups.map((g) => names(g.files))).toEqual([['T-1.ifc'], ['T-1.pdf'], ['T-1.ifc.pdf']]);
    expect(new Set(groups.map((g) => g.id)).size).toBe(3);
  });

  it('makes an IFC model a drawing of its own, and refuses it where none are shown', () => {
    const chosen = [file('T-1.pdf'), file('T-1.IFC')];

    const taken = groupFiles(chosen, { acceptsDxf: false, acceptsIfc: true });
    const refused = groupFiles(chosen, DXF_ONLY).refused;

    expect(taken.groups.map((g) => [g.stem, names(g.files)])).toEqual([
      ['T-1', ['T-1.pdf']],
      ['T-1', ['T-1.IFC']],
    ]);
    expect(refused.map((r) => [r.file.name, r.why])).toEqual([['T-1.IFC', 'ifc-off']]);
  });

  it('files a title under its language', () => {
    expect(titleField('مخطط الطابق')).toEqual({ titleAr: 'مخطط الطابق' });
    expect(titleField('Ground floor')).toEqual({ titleEn: 'Ground floor' });
  });
});
