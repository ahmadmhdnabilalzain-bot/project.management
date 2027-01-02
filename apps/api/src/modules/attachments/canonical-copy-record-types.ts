/**
 * The record types whose uploaded PDFs get a canonical copy (`canonicalCopy` in the registry).
 * The worker's rescan has no registry of the API's modules, so it asks this list. The API refuses
 * to start when a registered type wants a copy and is missing here, so a misspelt name cannot pass.
 * Names are written out: this core module imports no product module.
 */
export const CANONICAL_COPY_RECORD_TYPES: readonly string[] = [
  'submittal_revision',
  'drawing_revision',
];

/** The record types whose DXF files are made into a PDF (`drawingConversion` in the registry). */
export const DRAWING_CONVERSION_RECORD_TYPES: readonly string[] = [
  'submittal_revision',
  'drawing_revision',
];

/** The record types whose IFC files are converted (`modelConversion` in the registry). */
export const MODEL_CONVERSION_RECORD_TYPES: readonly string[] = ['drawing_revision'];
