import { describe, expect, it } from 'vitest';
import { printMark, type PrintFacts } from './print-mark.js';

const facts: PrintFacts = {
  drawingNumber: 'TWR1-ARC-SD-0001',
  code: 'C01',
  container: 'published',
  archiveReason: null,
  supersededByCode: null,
  voided: false,
  contractRevisionPending: false,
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

  it('marks a void drawing whatever its revision says', () => {
    expect(printMark({ ...facts, voided: true }).watermark).toBe('VOID');
  });

  it('says in both languages that no contract revision is published yet, above all else', () => {
    const mark = printMark({ ...facts, code: 'P01', contractRevisionPending: true });

    expect(mark.notices).toEqual([
      'Issued for construction, no contract revision published yet',
      'صدر للتنفيذ، ولم تُنشر مراجعة تعاقدية بعد',
    ]);
    // Never "current": a preliminary revision is not one to build from.
    expect(mark.lines[0]).toContain('Rev P01 · Preliminary revision');
    expect(mark.lines[0]).not.toContain('Current');
  });

  it('keeps an archived revision as it is while a contract revision is awaited', () => {
    const mark = printMark({
      ...facts,
      container: 'archived',
      archiveReason: 'superseded',
      contractRevisionPending: true,
    });

    expect([mark.watermark, mark.notices]).toEqual(['SUPERSEDED', undefined]);
  });
});
