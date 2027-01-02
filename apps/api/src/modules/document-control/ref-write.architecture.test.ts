import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findRefWrites } from '../../../test/support/ref-write.rule.js';

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));

/** The only files that may write a `ref`. A slice that stores a number adds its file here. */
const ALLOWED = new Set([
  'document-control.numbering.ts',
  // Stores the number NumberingService allocated when the request is sent.
  'rfis/rfi.service.ts',
  // Declare the column and copy it into the response; neither writes one.
  'rfis/rfi.schema.ts',
  'rfis/rfi.mapper.ts',
  // Stores what `NumberingService.allocateNumber` returned, at the first submit.
  'submittals/submittal-submit.service.ts',
  // Declares the column; it holds no logic that could write one.
  'submittals/submittal.schema.ts',
  // These copy the stored value out to the response and never write one.
  'submittals/submittal.mapper.ts',
  'submittals/submittal.repository.ts',
  // Copies the stored value into what a signer is shown and signs, and never writes one.
  'submittals/submittal-signable.ts',
  // Declares the column; it writes nothing.
  'register/drawings.schema.ts',
  // Stores the number NumberingService allocated, and copies it into the response.
  'register/drawing.service.ts',
  // Copy the stored value into what the assistant cites, and never write one.
  'rfis/rfi.assistant-tool.ts',
  'submittals/submittal.assistant-tool.ts',
  // Describes the response field.
  'register/drawing.contract.ts',
  // Declares the column; it writes nothing.
  'transmittals/transmittal.schema.ts',
  // Stores what `NumberingService.allocateNumber` returned, as a hand-off is recorded.
  'transmittals/transmittal.issuer.ts',
  // These copy the stored values out to the register and never write one.
  'transmittals/transmittal.mapper.ts',
  'transmittals/transmittal.repository.ts',
  // Copies the numbers of the listed records onto the sheet, and writes none.
  'transmittals/transmittal-sheet.ts',
  // Reads the number of the transmittal of a send into the response, and writes none.
  'sends/send.repository.ts',
]);

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    const isSource = entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts');
    return isSource && !ALLOWED.has(relative(MODULE_DIR, path)) ? [path] : [];
  });
}

describe('document control ref writes', () => {
  it('are_made_only_through_the_numbering_file', () => {
    const offenders = sourceFiles(MODULE_DIR).flatMap((file) =>
      findRefWrites(readFileSync(file, 'utf8')).map(
        (write) => `${relative(MODULE_DIR, file)}:${String(write.line)} ${write.text}`,
      ),
    );
    expect(
      offenders,
      'a ref comes only from NumberingService.allocateNumber (design 02 section 2.2)',
    ).toEqual([]);
  });
});
