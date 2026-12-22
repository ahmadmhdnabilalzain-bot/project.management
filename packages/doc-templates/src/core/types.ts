/** Contract between a template and whoever renders it. Plain data: no I/O, no framework. */

export type DocumentLocale = 'en' | 'ar';

/** Digit set of formatted numbers and dates. Identifiers always stay Latin (ADR-0017 D2). */
export type DocumentDigits = 'latn' | 'arab';

export interface FontFile {
  /** File name the page's CSS refers to, and the name of the file on disk. */
  readonly name: string;
  readonly sha256: string;
}

export interface BundleAsset {
  readonly name: string;
  readonly bytes: Uint8Array;
}

export interface TemplateManifest {
  readonly id: string;
  readonly version: number;
  readonly locales: readonly DocumentLocale[];
  readonly page: {
    readonly size: 'A4';
    readonly orientation: 'portrait';
    /** The band the running footer is drawn in. No text of the body reaches into it. */
    readonly bottomMarginMm: number;
  };
  /** `pdfa-2u` for controlled records, `plain` for working exports (ADR-0017 D3). */
  readonly archivalProfile: 'pdfa-2u' | 'plain';
  readonly audience: 'record' | 'requester';
  /** `contract` templates read contract money and need a money-free variant (D7). */
  readonly commercialScope: 'none' | 'contract';
  readonly maxSensitivity: 'S0' | 'S1' | 'S2';
}

/** Everything a renderer needs. The page refers to fonts and assets by bare file name only. */
export interface RenderBundle {
  readonly template: { readonly id: string; readonly version: number };
  readonly locale: DocumentLocale;
  readonly title: string;
  readonly archivalProfile: TemplateManifest['archivalProfile'];
  readonly indexHtml: string;
  /** Text lower on a page than this is the running footer, not the page's content. */
  readonly bottomMarginMm: number;
  readonly assets: readonly BundleAsset[];
  readonly fonts: readonly FontFile[];
  /** Every free-text value by field path, for the glyph-coverage check. Never log the values. */
  readonly textFields: Readonly<Record<string, string>>;
}
