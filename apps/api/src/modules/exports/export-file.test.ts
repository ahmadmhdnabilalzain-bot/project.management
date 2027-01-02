import { describe, expect, it } from 'vitest';
import { writeExportFile } from './export-file.js';

const request = {
  table: { title: 'Requests', columns: [{ header: 'Number', kind: 'token' as const }], rows: [] },
  format: 'pdf' as const,
  locale: 'en' as const,
  projectName: 'Creek Tower',
  companyName: 'Gulf Build Contracting',
  personName: 'Sample Person',
  generatedOn: '2027-01-01',
  createdAt: new Date('2027-01-01T08:00:00Z'),
  correlationId: 'test',
  signal: new AbortController().signal,
};

const renderer = {
  render: () => Promise.resolve({ pdf: new Uint8Array([1]) } as never),
};

describe('the file of an export', () => {
  // A company's legal name has no limit of its own, and the letterhead takes 160 characters.
  it.each([
    ['longer than the letterhead takes', 'Gulf Build '.repeat(20)],
    ['with a line break in it', 'Gulf Build\nContracting'],
    ['cut in the middle of a two-unit character', `${'a'.repeat(159)}\u{1F3D7}`],
  ])('is written for a company name %s', async (_, companyName) => {
    await expect(writeExportFile(renderer, { ...request, companyName })).resolves.toEqual(
      new Uint8Array([1]),
    );
  });
});
