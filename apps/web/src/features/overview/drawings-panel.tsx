import type { Drawing } from '@pm/contracts';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { SheetIcon } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { Panel, PANEL_LINK } from './panel';

export const DRAWINGS_PATH = '/projects/$projectId/document-control';
const SHOWN = 4;

/** The drawings that changed last among those the reader can open, with the revision in force. */
export function DrawingsPanel({
  id,
  projectId,
  drawings,
}: {
  readonly id: string;
  readonly projectId: string;
  readonly drawings: readonly Drawing[];
}) {
  const { t, i18n } = useTranslation('overview');
  const format = useFormatters();
  const isArabic = i18n.resolvedLanguage === 'ar';
  return (
    <Panel
      id={id}
      title={t('drawingsTitle')}
      aside={
        <Link to={DRAWINGS_PATH} params={{ projectId }} className={PANEL_LINK}>
          {t('openRegister')}
        </Link>
      }
    >
      {drawings.length === 0 ? (
        <p className="px-4 py-6 text-text-muted md:px-5">{t('noDrawings')}</p>
      ) : (
        <ul>
          {drawings.slice(0, SHOWN).map((drawing) => (
            <li key={drawing.id} className="border-b border-divider last:border-b-0">
              <Link
                to={`${DRAWINGS_PATH}/drawings/$drawingId`}
                params={{ projectId, drawingId: drawing.id }}
                className="flex min-h-13 items-center gap-3 px-4 py-1 transition-colors duration-(--dur-fast) hover:bg-surface-2 md:px-5"
              >
                <SheetIcon className="size-5 shrink-0 text-text-muted" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">
                    <bdi>
                      {(isArabic
                        ? (drawing.titleAr ?? drawing.titleEn)
                        : (drawing.titleEn ?? drawing.titleAr)) ?? drawing.ref}
                    </bdi>
                  </span>
                  <span className="truncate text-sm text-text-muted">
                    <bdi>{drawing.ref}</bdi>
                    {' · '}
                    {format.date(new Date(drawing.updatedAt))}
                  </span>
                </span>
                {drawing.currentRevision && (
                  <span className="rounded-control border border-divider-strong px-2 text-sm font-medium tabular-nums">
                    <bdi>{drawing.currentRevision.code}</bdi>
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
