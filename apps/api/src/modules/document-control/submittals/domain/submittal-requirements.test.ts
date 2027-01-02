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
  proposedAs: 'subcontractor',
  companyName: 'Gulf Facade Works',
  tradeLicenceNo: 'CN-1',
  approvedActivities: 'Facades',
  sampleDescription: 'Honed, warm grey',
  activityNodeId: '9f1c2c39-6a1f-4f0e-9d1e-2f6f9c0b7a12',
  fileRoles: ['primary', 'datasheet', 'compliance_statement', 'hazard_summary', 'sample_submitted'],
};

const without = (kind: (typeof SUBMITTAL_KINDS)[number], change: Partial<SubmittalContent>) =>
  missingFields(kind, { ...complete, ...change });

describe('missingFields', () => {
  it('finds nothing missing in a complete submittal of every kind', () => {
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

  it('needs the activity, the document and the hazard summary of a method statement or RAMS', () => {
    for (const kind of ['method_statement', 'rams'] as const) {
      expect(without(kind, { fileRoles: [], activityNodeId: null })).toEqual([
        'activityNodeId',
        'files.primary',
        'files.hazard_summary',
      ]);
    }
  });

  it('needs the file and the register number of a drawing', () => {
    expect(without('drawing', { fileRoles: [], drawingRef: null, wbsNodeId: null })).toEqual([
      'drawingRef',
      'files.primary',
    ]);
  });

  it('needs the file and the section of a specification', () => {
    expect(without('specification', { fileRoles: [], specSection: '' })).toEqual([
      'specSection',
      'files.primary',
    ]);
  });

  it('needs the submitted sample and the section of a material sample', () => {
    const missing = { fileRoles: [], specSection: null, sampleDescription: ' ' };

    expect(without('material_sample', missing)).toEqual([
      'specSection',
      'sampleDescription',
      'files.sample_submitted',
    ]);
  });

  it('needs one title, in either language, and a discipline, for every kind', () => {
    for (const kind of SUBMITTAL_KINDS) {
      expect(without(kind, { titleEn: '  ', titleAr: null, disciplineCode: null })).toEqual([
        'title',
        'disciplineCode',
      ]);
      expect(without(kind, { titleEn: null, titleAr: 'بلاط' })).toEqual([]);
    }
  });
});
