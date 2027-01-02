/**
 * Whether a file of a submittal is reviewed, stamped and signed as a PDF made from it: every PDF
 * as its canonical copy, and a drawing file when it is the drawing under review. A drawing file
 * added for any other reason is sent as it is.
 */
export const isReviewedAsPdf = (file: {
  readonly contentType: string;
  readonly role: string;
}): boolean =>
  file.contentType === 'application/pdf' ||
  (file.contentType === 'image/vnd.dxf' && file.role === 'primary');
