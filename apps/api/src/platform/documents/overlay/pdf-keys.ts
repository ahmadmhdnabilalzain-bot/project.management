/**
 * Keys of the PDF format under which a stream could be met. A key that is here may be named in a
 * log; any other is content of the file and is not.
 */
export const PDF_KEYS: ReadonlySet<string> = new Set(
  [
    'A AA AF AP Alt Alternate Alternates Annots B BBox BG BG2 BlackPoint CF CharProcs CIDSet',
    'CIDSystemInfo CIDToGIDMap ColorSpace Colorants Contents Cs D DecodeParms DestOutputProfile',
    'DescendantFonts Encoding ExtGState F Font FontDescriptor FontFile FontFile2 FontFile3 Form',
    'Function Functions G Group HT ICCProfile ID JBIG2Globals JS Lab Mask Matrix Measure Metadata',
    'MK N Names OC OPI OpenAction Outlines OutputIntents PA Pattern PieceInfo Popup Properties',
    'PtData R Ref Resources RichMediaContent SMask Shading Sound StructTreeRoot Style TR TR2 Thumb',
    'ToUnicode UCR UCR2 UR3 Win XFA XObject data font graphicsState list softMask',
  ]
    .join(' ')
    .split(' '),
);
