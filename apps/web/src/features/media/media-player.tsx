/**
 * Plays a short video or voice note in the page (P-MEDIA). The whole file is read first, over the
 * signed link, and played from memory: the link lives a minute, so a player that asked for parts
 * of it would stop at the first seek after that. Recordings are limited to 100 MiB.
 */
import type { MediaKind } from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ErrorState } from '../../components/ui';
import { withNamespace } from '../../i18n/lazy-namespace';
import ar from '../../locales/ar/media.json';
import en from '../../locales/en/media.json';

declare module '../../i18n/resources' {
  interface LazyNamespaces {
    readonly media: typeof en;
  }
}

interface MediaPlayerProps {
  readonly url: string;
  readonly kind: MediaKind;
  readonly contentType: string;
  readonly name: string;
  /** Asks for a new link; the player then reads from it. */
  readonly onRetry: () => void;
}

/**
 * Gives the element an address for bytes held by the page, and takes it back when the element
 * goes.
 */
function useSourceRef(blob: Blob | undefined) {
  return useCallback(
    (element: HTMLMediaElement | null) => {
      if (element === null || blob === undefined) return undefined;
      const address = URL.createObjectURL(blob);
      element.src = address;
      return () => {
        element.removeAttribute('src');
        URL.revokeObjectURL(address);
      };
    },
    [blob],
  );
}

function Player({ url, kind, contentType, name, onRetry }: MediaPlayerProps) {
  const { t } = useTranslation('media');
  const [isUnplayable, setUnplayable] = useState(false);
  const bytes = useQuery({
    queryKey: ['media-bytes', url],
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }): Promise<Blob> => {
      const answer = await fetch(url, {
        signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
      // The address is signed, so the message must not carry it.
      if (!answer.ok) throw new Error(`Status ${String(answer.status)}`);
      return new Blob([await answer.arrayBuffer()], { type: contentType });
    },
  });
  const source = useSourceRef(bytes.data);

  if (bytes.error) {
    return (
      <ErrorState title={t('failedTitle')} error={bytes.error} onRetry={onRetry} headingLevel={3} />
    );
  }
  if (bytes.data === undefined) {
    return (
      <p role="status" className="text-text-muted">
        {t('loading')}
      </p>
    );
  }
  const shown = {
    ref: source,
    controls: true,
    'aria-label': t(kind, { name }),
    onError: () => {
      setUnplayable(true);
    },
  };
  return (
    <div className="flex w-full flex-col gap-2">
      {/* A recording taken on site has no captions to offer. */}
      {kind === 'video' ? (
        <video {...shown} playsInline className="max-h-[70vh] w-full rounded-card bg-surface-2" />
      ) : (
        <audio {...shown} className="w-full" />
      )}
      {isUnplayable && (
        <p role="alert" className="text-sm text-critical">
          {t('cannotPlay')}
        </p>
      )}
    </div>
  );
}

export const MediaPlayer = withNamespace('media', { en, ar }, Player);
