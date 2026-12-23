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
 * "Projects" and its dash, drawn in the letters of "Flow" in the wordmark (Montserrat Light, SIL
 * Open Font License) in the wordmark's own units: 1000 to the em, on the same baseline.
 */
const DRAWN = {
  descriptor: 'Projects',
  dash: 'M0 -250V-287H500V-250Z',
  dashWidth: 500,
  word: 'M122 0V-700H373Q461 -700 524 -672Q587 -644 621 -592Q655 -539 655 -464Q655 -391 621 -338Q587 -285 524 -257Q461 -229 373 -229H150L173 -253V0ZM173 -250 150 -275H373Q486 -275 544 -324Q603 -374 603 -464Q603 -555 544 -604Q486 -654 373 -654H150L173 -679ZM795 0V-522H843V-379L838 -395Q860 -458 912 -492Q964 -526 1042 -526V-477Q1039 -477 1036 -478Q1033 -478 1030 -478Q943 -478 894 -424Q845 -369 845 -272V0ZM1379 4Q1304 4 1246 -30Q1187 -64 1152 -124Q1118 -184 1118 -261Q1118 -339 1152 -398Q1187 -458 1246 -492Q1304 -526 1379 -526Q1454 -526 1513 -492Q1572 -458 1606 -398Q1640 -339 1640 -261Q1640 -184 1606 -124Q1572 -64 1513 -30Q1454 4 1379 4ZM1379 -41Q1439 -41 1487 -68Q1535 -96 1562 -146Q1589 -196 1589 -261Q1589 -327 1562 -376Q1535 -426 1487 -454Q1439 -481 1379 -481Q1319 -481 1272 -454Q1224 -426 1196 -376Q1169 -327 1169 -261Q1169 -196 1196 -146Q1224 -96 1272 -68Q1319 -41 1379 -41ZM1707 198Q1676 198 1647 190Q1618 181 1599 163L1619 126Q1652 155 1704 155Q1749 155 1774 128Q1798 101 1798 50V-522H1848V52Q1848 118 1812 158Q1775 198 1707 198ZM1823 -649Q1806 -649 1794 -661Q1782 -673 1782 -689Q1782 -706 1794 -718Q1806 -730 1823 -730Q1841 -730 1852 -718Q1864 -707 1864 -690Q1864 -673 1852 -661Q1841 -649 1823 -649ZM2271 4Q2192 4 2132 -30Q2071 -64 2036 -124Q2002 -184 2002 -261Q2002 -339 2034 -398Q2067 -458 2124 -492Q2181 -526 2252 -526Q2323 -526 2380 -493Q2436 -460 2468 -400Q2501 -341 2501 -263Q2501 -260 2500 -256Q2500 -253 2500 -249H2039V-288H2473L2453 -269Q2454 -330 2428 -378Q2401 -427 2356 -454Q2311 -482 2252 -482Q2194 -482 2148 -454Q2103 -427 2077 -378Q2051 -330 2051 -268V-259Q2051 -195 2080 -146Q2108 -96 2158 -68Q2208 -41 2272 -41Q2322 -41 2366 -59Q2409 -77 2439 -114L2468 -81Q2434 -39 2382 -18Q2331 4 2271 4ZM2863 4Q2787 4 2728 -30Q2668 -64 2634 -124Q2599 -184 2599 -261Q2599 -339 2634 -399Q2668 -459 2728 -492Q2787 -526 2863 -526Q2926 -526 2978 -502Q3029 -478 3061 -430L3024 -403Q2996 -443 2954 -462Q2912 -481 2863 -481Q2802 -481 2754 -454Q2705 -426 2678 -376Q2650 -327 2650 -261Q2650 -195 2678 -146Q2705 -96 2754 -68Q2802 -41 2863 -41Q2912 -41 2954 -60Q2996 -79 3024 -119L3061 -92Q3029 -44 2978 -20Q2926 4 2863 4ZM3369 4Q3300 4 3264 -34Q3227 -72 3227 -138V-636H3277V-143Q3277 -93 3302 -66Q3327 -39 3374 -39Q3423 -39 3455 -68L3476 -33Q3456 -14 3428 -5Q3399 4 3369 4ZM3131 -479V-522H3443V-479ZM3747 4Q3682 4 3626 -15Q3569 -34 3538 -63L3561 -103Q3591 -77 3641 -58Q3691 -40 3749 -40Q3831 -40 3867 -67Q3903 -94 3903 -138Q3903 -170 3884 -188Q3866 -207 3835 -217Q3804 -227 3767 -234Q3730 -240 3693 -248Q3656 -256 3625 -271Q3594 -286 3576 -312Q3557 -339 3557 -383Q3557 -423 3579 -455Q3601 -487 3645 -506Q3689 -526 3755 -526Q3804 -526 3854 -512Q3903 -498 3934 -475L3911 -435Q3878 -460 3837 -471Q3796 -482 3754 -482Q3678 -482 3642 -454Q3607 -426 3607 -384Q3607 -351 3626 -332Q3644 -312 3675 -302Q3706 -291 3743 -284Q3780 -278 3817 -270Q3854 -262 3885 -248Q3916 -233 3934 -208Q3953 -182 3953 -139Q3953 -96 3930 -64Q3906 -32 3860 -14Q3814 4 3747 4Z',
  wordWidth: 3987,
} as const;

/** One drawn piece on the wordmark's baseline; a tail such as that of the "j" hangs below it. */
function Drawn({
  path,
  width,
  className,
  label,
}: {
  readonly path: string;
  readonly width: number;
  readonly className?: string | false;
  readonly label?: string;
}) {
  return (
    <svg
      viewBox={`0 -787 ${String(width)} 795`}
      fill="currentColor"
      className={cx('h-[0.795em] w-auto shrink-0 overflow-visible', className)}
      {...(label === undefined ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label })}
    >
      <path d={path} />
    </svg>
  );
}

/**
 * The product lockup: the wordmark, a dash and the descriptor as one logo, all at one scale. The
 * type size is the only size to set (a `text-*` class): 1 em is the em of the wordmark's letters.
 * "Projects" is drawn; another descriptor (Arabic, or a client's own, L-059) is type of the same
 * height in Alexandria, the nearest typeface the product carries.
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
  const descriptor = PRODUCT_DESCRIPTOR[language];
  return (
    <span className={cx('flex items-baseline gap-[0.257em] leading-none', className)}>
      <Wordmark className="h-[0.795em]" />
      <Drawn path={DRAWN.dash} width={DRAWN.dashWidth} className={cx('text-text-muted', short)} />
      {descriptor === DRAWN.descriptor ? (
        <Drawn
          path={DRAWN.word}
          width={DRAWN.wordWidth}
          label={descriptor}
          className={cx('text-ink', short)}
        />
      ) : (
        <span className={cx("font-['Alexandria'] whitespace-nowrap text-ink", short)}>
          {descriptor}
        </span>
      )}
    </span>
  );
}
