import { describe, expect, it } from 'vitest';
import { RequestValidationError } from '../../../../platform/errors/request-validation.error.js';
import { readSectionFile } from './section-file.js';

const refusedAt = (csv: string): string[] => {
  try {
    readSectionFile(csv);
  } catch (error) {
    if (error instanceof RequestValidationError) return error.fieldErrors.map(({ path }) => path);
    throw error;
  }
  throw new Error('The file was accepted.');
};

describe('readSectionFile', () => {
  it('reads the numbers and titles, and names the columns it left', () => {
    const csv = 'Section_No,title_en,title_ar,price\r\n09 30 13,Ceramic tiling,البلاط,12\n';
    expect(readSectionFile(csv)).toEqual({
      rows: [{ sectionNo: '09 30 13', titleEn: 'Ceramic tiling', titleAr: 'البلاط' }],
      ignoredColumns: ['price'],
    });
  });

  it('leaves out an empty optional cell', () => {
    const { rows } = readSectionFile('section_no,title_en,title_ar,division\n01,General,,\n');
    expect(rows).toEqual([{ sectionNo: '01', titleEn: 'General' }]);
  });

  it('names every line that is wrong', () => {
    expect(refusedAt('section_no,title_en\n,No number\n02,\n02,Twice\n')).toEqual([
      'csv.line.2.sectionNo',
      'csv.line.3.titleEn',
      'csv.line.4.sectionNo',
    ]);
  });

  it('takes two spellings of one number for the same number', () => {
    expect(
      refusedAt('section_no,title_en\n09 30 13,Tiles\n09.30.13,Again\n093013,And again\n'),
    ).toEqual(['csv.line.3.sectionNo', 'csv.line.4.sectionNo']);
    expect(refusedAt('section_no,title_en\n. .,Only separators\n')).toEqual([
      'csv.line.2.sectionNo',
    ]);
  });

  it('refuses a file without the columns it needs, and an unreadable one', () => {
    expect(refusedAt('section_no\n01\n')).toEqual(['csv.line.1']);
    expect(refusedAt('section_no,title_en\n')).toEqual(['csv']);
    expect(refusedAt('section_no,title_en\n01,"open\n')).toEqual(['csv.line.2']);
  });
});
