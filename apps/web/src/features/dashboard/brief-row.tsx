import { Link } from '@tanstack/react-router';
import { useId, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '../../i18n/use-language';
import { useOpensScreen } from '../notifications/opens-screen';

/** A record's own words in the reader's language, or in the one they were written in. */
export function useEitherLanguage() {
  const language = useLanguage();
  return (en: string | null, ar: string | null): string =>
    (language === 'ar' ? (ar ?? en) : (en ?? ar)) ?? '';
}

export interface BriefRowProps {
  /** What the record is called, and what following it opens. */
  readonly name: ReactNode;
  /** Null where the reader may read the row and not open the record. */
  readonly link: string | null;
  /** What else the card says of it. */
  readonly details: ReactNode;
  /** By when, or how late. */
  readonly note?: ReactNode;
  /** Marks the row's edge, beside the words that say it is late. */
  readonly late?: boolean;
}

/** One record of a short list: what it is, then which one, then by when. */
export function BriefRow({ name, link, details, note, late }: BriefRowProps) {
  const opensScreen = useOpensScreen();
  const detailsId = useId();
  return (
    <li
      className={`border-b border-divider border-s-4 py-2 ps-3 last:border-b-0 ${
        late ? 'border-s-critical' : 'border-s-transparent'
      }`}
    >
      <p className="font-medium text-ink">
        {link !== null && opensScreen(link) ? (
          <Link
            to={link}
            aria-describedby={detailsId}
            // Padding taken back by the margin: a full touch target that does not move the text.
            className="text-accent-text underline-offset-4 hover:underline max-md:-my-2.5 max-md:inline-block max-md:py-2.5 max-md:underline"
          >
            <bdi>{name}</bdi>
          </Link>
        ) : (
          <bdi>{name}</bdi>
        )}
      </p>
      <p id={detailsId} className="text-sm text-text-muted">
        {details}
      </p>
      {note !== undefined && <p className="mt-1 text-sm">{note}</p>}
    </li>
  );
}

/** What stands under a list: that it is cut, and where all of it is. */
export function BriefFooter({
  title,
  register,
  shown,
}: {
  readonly title: string;
  readonly register: string;
  /** The number of rows shown, when there are more than them. */
  readonly shown?: number | undefined;
}) {
  const { t } = useTranslation('dashboard');
  const opensScreen = useOpensScreen();
  if (shown === undefined && !opensScreen(register)) return null;
  return (
    <p className="mt-3 flex flex-wrap gap-x-3 text-sm text-text-muted">
      {shown !== undefined && <span>{t('board.firstOnly', { count: shown })}</span>}
      {opensScreen(register) && (
        <Link
          to={register}
          aria-label={t('register.openOf', { title })}
          className="text-accent-text underline underline-offset-4 max-md:inline-block max-md:py-2.5"
        >
          {t('register.openRegister')}
        </Link>
      )}
    </p>
  );
}
