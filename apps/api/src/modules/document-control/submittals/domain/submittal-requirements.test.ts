import { describe, expect, it } from 'vitest';
import { missingFields, SUBMITTAL_KINDS, type SubmittalContent } from './submittal-requirements.js';

const complete: SubmittalContent = {
  titleEn: 'Porcelain floor tiles',
  titleAr: null,
  disciplineCode: 'ARC',
  wbsNodeId: '9f1c2c39-6a1f-4f0e-9d1e-2f6f9c0b7a11',
  specSection: '09 30 13',
  countryOfOrigin: 'AE',
  drawingRef: 'A-101',
  fileRoles: ['primary', 'datasheet', 'compliance_statement'],
};

const without = (kind: (typeof SUBMITTAL_KINDS)[number], change: Partial<SubmittalContent>) =>
  missingFields(kind, { ...complete, ...change });

describe('missingFields', () => {
  it('finds nothing missing in a complete submittal of either kind', () => {
    for (const kind of SUBMITTAL_KINDS) expect(missingFields(kind, complete)).toEqual([]);
  });

  it('needs a datasheet, a compliance statement, the origin and the section of a material', () => {
    expect(without('mas', { fileRoles: [], countryOfOrigin: null, specSection: ' ' })).toEqual([
      'specSection',
      'countryOfOrigin',
      'files.datasheet',
      'files.compliance_statement',
    ]);
  });

  it('needs a drawing file, the work package and the drawing reference of a shop drawing', () => {
    expect(without('shop_drawing', { fileRoles: [], wbsNodeId: null, drawingRef: '' })).toEqual([
      'wbsNodeId',
      'drawingRef',
      'files.primary',
    ]);
  });

  it('needs one title, in either language, and a discipline, for both kinds', () => {
    for (const kind of SUBMITTAL_KINDS) {
      expect(without(kind, { titleEn: '  ', titleAr: null, disciplineCode: null })).toEqual([
        'title',
        'disciplineCode',
      ]);
      expect(without(kind, { titleEn: null, titleAr: 'بلاط' })).toEqual([]);
    }
  });
});
