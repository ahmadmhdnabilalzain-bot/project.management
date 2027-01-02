import { describe, expect, it } from 'vitest';
import { printMark, type PrintFacts } from './print-mark.js';

const facts: PrintFacts = {
  drawingNumber: 'TWR1-ARC-SD-0001',
  code: 'C01',
  container: 'published',
  archiveReason: null,
  supersededByCode: null,
  voided: false,
  forTender: false,
  printedAt: new Date('2026-12-23T22:30:00Z'),
  personName: 'Sara Khan',
  companyName: 'Acme Contracting',
  url: 'https://client.example/x',
};

describe('what a print copy says', () => {
  it('names the drawing, the revision and who printed it when, in UAE time', () => {
    expect(printMark(facts)).toEqual({
      lines: [
        'UNCONTROLLED WHEN PRINTED · TWR1-ARC-SD-0001 · Rev C01 · Current when printed',
        'Printed 2026-12-24 02:30 (UAE) by Sara Khan, Acme Contracting',
      ],
      watermark: undefined,
      qrText: 'https://client.example/x',
    });
  });

  it.each([
    ['superseded', 'C02', 'SUPERSEDED BY C02', 'SUPERSEDED'],
    ['superseded', null, 'SUPERSEDED', 'SUPERSEDED'],
    ['withdrawn', null, 'WITHDRAWN', 'WITHDRAWN'],
    ['project_closed', null, 'ARCHIVED AT PROJECT CLOSEOUT', 'ARCHIVED'],
  ] as const)('marks an archived revision: %s', (archiveReason, supersededByCode, said, across) => {
    const mark = printMark({ ...facts, container: 'archived', archiveReason, supersededByCode });

    expect(mark.lines[0].endsWith(`· ${said}`)).toBe(true);
    expect(mark.watermark).toBe(across);
  });

  it('says in both languages that a tender revision is not for construction', () => {
    const mark = printMark({ ...facts, forTender: true });

    expect(mark.lines[0]).toContain(
      '· ISSUED FOR TENDER - NOT FOR CONSTRUCTION / صادر للمناقصة - ليس للتنفيذ ·',
    );
    expect(mark.watermark).toBe('NOT FOR CONSTRUCTION · ليس للتنفيذ');
  });

  it('keeps the stronger word across a tender revision that is no longer current', () => {
    const mark = printMark({
      ...facts,
      forTender: true,
      container: 'archived',
      archiveReason: 'superseded',
    });

    expect(mark.lines[0]).toContain('ISSUED FOR TENDER - NOT FOR CONSTRUCTION');
    expect(mark.watermark).toBe('SUPERSEDED');
  });

  it('marks a void drawing whatever its revision says', () => {
    expect(printMark({ ...facts, voided: true }).watermark).toBe('VOID');
  });
});
