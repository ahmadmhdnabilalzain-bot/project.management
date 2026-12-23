import { BRAND_ASSETS, PRODUCT_DESCRIPTOR, PRODUCT_FAMILY } from '../../brand';
import { useLanguage } from '../../i18n/use-language';
import { cx } from './class-names';

/**
 * The MubinFlow wordmark: ink on light pages, paper on dark ones (docs/design/brand-and-theme.md,
 * "Logo"). Both files are in the markup and CSS shows the one that matches `<html data-theme>`,
 * so it is right before the first paint and needs no script. The Latin wordmark is used in the
 * Arabic interface too. Never retype the name in another font, and never recolour the files.
 *
 * Height is the only size to set (the files carry their own proportions). Keep it 20 px or more
 * in width terms: below a wordmark width of 96 px use the monogram instead.
 */
export function Wordmark({ className = 'h-5' }: { readonly className?: string }) {
  return (
    <>
      <img
        src={BRAND_ASSETS.wordmarkInk}
        alt={PRODUCT_FAMILY}
        className={cx('block w-auto dark:hidden', className)}
      />
      <img
        src={BRAND_ASSETS.wordmarkPaper}
        alt={PRODUCT_FAMILY}
        className={cx('hidden w-auto dark:block', className)}
      />
    </>
  );
}

/**
 * The product lockup: the wordmark, a dash and the descriptor in the product's type, on one
 * baseline. The type size is the only size to set (a `text-*` class): the wordmark is scaled so
 * that its capitals (700 of the file's 795 units) match those of the type (0.698 em).
 * `isShortOnTablets` leaves the wordmark alone below `lg`, for a bar that needs the room.
 */
export function Lockup({
  className = 'text-2xl',
  isShortOnTablets = false,
}: {
  readonly className?: string;
  readonly isShortOnTablets?: boolean;
}) {
  const language = useLanguage();
  const short = isShortOnTablets && 'max-lg:hidden print:inline';
  return (
    <span className={cx('flex items-baseline gap-[0.3em] leading-none', className)}>
      <Wordmark className="h-[0.793em]" />
      <span aria-hidden="true" className={cx('text-text-muted', short)}>
        –
      </span>
      <span className={cx('whitespace-nowrap text-ink', short)}>
        {PRODUCT_DESCRIPTOR[language]}
      </span>
    </span>
  );
}
