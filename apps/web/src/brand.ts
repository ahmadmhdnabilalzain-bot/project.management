import clientBrand from './config/client-brand.json';
import type { Language } from './i18n/resources';

/**
 * A client copy's own name and logo (`client/`, L-059), filled in by the web build
 * (vite-plugins/client-folder.ts). Empty in the master and in tests.
 */
const client = clientBrand as {
  readonly family?: string;
  readonly descriptor?: Readonly<Record<Language, string>>;
  readonly wordmarkInk?: string;
  readonly wordmarkPaper?: string;
};

/**
 * The product name, written here and nowhere else (src/brand.test.ts fails on a stray copy).
 * The product is called "MubinFlow - Project Management", after the owner's other product,
 * MubinFlow, whose look it shares (docs/design/brand-and-theme.md). The Latin wordmark stays in
 * the Arabic interface too, as it does in MubinFlow: only the descriptor is translated. No
 * trademark symbols are used anywhere. The repository, the `@pm/*` packages and code identifiers
 * keep their names.
 */
export const PRODUCT_FAMILY: string = client.family ?? 'MubinFlow';

/** The words after the family name, in each language. */
export const PRODUCT_DESCRIPTOR: Readonly<Record<Language, string>> = Object.freeze(
  client.descriptor ?? { en: 'Project Management', ar: 'إدارة المشاريع' },
);

/** "MubinFlow - Project Management" / "MubinFlow - إدارة المشاريع". */
export const PRODUCT_NAME: Readonly<Record<Language, string>> = Object.freeze({
  en: `${PRODUCT_FAMILY} - ${PRODUCT_DESCRIPTOR.en}`,
  ar: `${PRODUCT_FAMILY} - ${PRODUCT_DESCRIPTOR.ar}`,
});

/** The brand files in `public/brand` (copied from the MubinFlow logo set, docs/design/brand-and-theme.md). */
export const BRAND_ASSETS = Object.freeze({
  /** Ink wordmark, for light pages. */
  wordmarkInk: client.wordmarkInk ?? '/brand/mubinflow-wordmark-ink.svg',
  /** Paper wordmark, for dark pages. */
  wordmarkPaper: client.wordmarkPaper ?? '/brand/mubinflow-wordmark-paper.svg',
  faviconSvg: '/brand/favicon.svg',
  favicon32: '/brand/favicon-32.png',
  favicon16: '/brand/favicon-16.png',
  appleTouchIcon: '/brand/app-icon-180.png',
});

/**
 * The text for `<title>`: "Approvals · MubinFlow" (the page first, a short suffix, so tabs tell
 * apart), or the full product name when there is no page.
 */
export function documentTitle(language: Language, page?: string): string {
  // Collapse runs of spaces and drop one trailing full stop: " Pay  groups. " becomes "Pay groups".
  const words = (page ?? '').split(' ').filter((word) => word !== '');
  const joined = words.join(' ');
  const cleaned = joined.endsWith('.') ? joined.slice(0, -1) : joined;
  return cleaned === '' ? PRODUCT_NAME[language] : `${cleaned} · ${PRODUCT_FAMILY}`;
}
