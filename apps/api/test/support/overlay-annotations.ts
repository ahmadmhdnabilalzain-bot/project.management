/** Source files that carry annotations, form fields and scripts. */
import { type PDFDocument, PDFName, PDFNumber, PDFString, StandardFonts } from '@cantoo/pdf-lib';
import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';

export interface Note {
  /** What its appearance writes. */
  readonly text: string;
  readonly rect: [number, number, number, number];
  readonly flags?: number;
  readonly subtype?: string;
  readonly withoutAppearance?: boolean;
}

export const PRINT = 4;
export const HIDDEN = 2;
export const NO_VIEW = 32;
export const NO_ROTATE = 16;

/** Adds an annotation whose appearance fills its rectangle white and writes `text` in it. */
export async function annotate(document: PDFDocument, pageIndex: number, note: Note) {
  const { context } = document;
  const font = await document.embedFont(StandardFonts.Helvetica);
  const width = note.rect[2] - note.rect[0];
  const height = note.rect[3] - note.rect[1];
  const appearance = context.register(
    context.stream(
      `1 g 0 0 ${String(width)} ${String(height)} re f ` +
        `0 g BT /F 10 Tf 2 2 Td ${font.encodeText(note.text).toString()} Tj ET`,
      {
        Type: 'XObject',
        Subtype: 'Form',
        BBox: [0, 0, width, height],
        Resources: { Font: { F: font.ref } },
      },
    ),
  );
  const annotation = context.obj({
    Type: 'Annot',
    Subtype: note.subtype ?? 'Square',
    Rect: note.rect,
  });
  annotation.set(PDFName.of('F'), PDFNumber.of(note.flags ?? PRINT));
  if (note.withoutAppearance !== true) {
    annotation.set(PDFName.of('AP'), context.obj({ N: appearance }));
  }
  document.getPage(pageIndex).node.addAnnot(context.register(annotation));
}

/** Scripts and actions everywhere a file can carry them. */
export function addScripts(document: PDFDocument): void {
  const { context, catalog } = document;
  const script = () =>
    context.register(
      context.obj({ S: 'JavaScript', JS: PDFString.of('app.alert("SCRIPT-MARKER")') }),
    );
  catalog.set(PDFName.of('OpenAction'), script());
  catalog.set(PDFName.of('AA'), context.obj({ WC: script() }));
  catalog.set(
    PDFName.of('Names'),
    context.obj({ JavaScript: { Names: [PDFString.of('a'), script()] } }),
  );
  catalog.set(
    PDFName.of('Outlines'),
    context.register(context.obj({ Type: 'Outlines', First: context.obj({ A: script() }) })),
  );
  document.getPage(0).node.set(PDFName.of('AA'), context.obj({ O: script() }));
}

/** What a viewer finds beside the page drawing, page by page. */
export async function interactiveParts(pdf: Uint8Array) {
  const task = getDocument({ data: Uint8Array.from(pdf), verbosity: VerbosityLevel.ERRORS });
  const document = await task.promise;
  try {
    let annotations = 0;
    for (let number = 1; number <= document.numPages; number += 1) {
      annotations += (await (await document.getPage(number)).getAnnotations()).length;
    }
    return {
      annotations,
      formFields: (await document.getFieldObjects()) === null ? 0 : 1,
      openAction: await document.getOpenAction(),
      outline: await document.getOutline(),
    };
  } finally {
    await task.destroy();
  }
}
