/** The pinned typefaces of the app (ADR-0017 D2, L-063), read once for the print copies. */
import { readFile } from 'node:fs/promises';
import { FONT_DIRECTORY, FONT_FAMILIES } from '@pm/doc-templates';
import type { PrintFonts } from '../../../platform/documents/overlay/print-copy.js';

export function printFonts(): () => Promise<PrintFonts> {
  let read: Promise<PrintFonts> | undefined;
  const face = async (family: string, weight: 'regular' | 'bold'): Promise<Uint8Array> => {
    const file = FONT_FAMILIES.find((candidate) => candidate.family === family)?.[weight];
    if (file === undefined) throw new Error(`The font ${family} ${weight} is not bundled.`);
    return readFile(new URL(file.name, FONT_DIRECTORY));
  };
  return () => {
    read ??= Promise.all([
      face('PM Latin', 'regular'),
      face('PM Latin', 'bold'),
      face('PM Arabic', 'regular'),
      face('PM Arabic', 'bold'),
    ]).then(([regular, bold, arabic, arabicBold]) => ({ regular, bold, arabic, arabicBold }));
    return read;
  };
}
