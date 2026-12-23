import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import type { Photo } from './offline/outbox';

/** Photos of the blocker: kept on the device the moment they are picked. */
export function PhotoField({
  photos,
  onAdd,
  onRemove,
}: {
  readonly photos: readonly Photo[];
  readonly onAdd: (files: readonly File[]) => void;
  readonly onRemove: (photoId: string) => void;
}) {
  const { t } = useTranslation('blockers');
  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1 text-sm font-medium text-text">
        {t('offline.photos')}
        <input
          type="file"
          accept="image/jpeg,image/png"
          multiple
          className="min-h-11 text-base font-normal"
          onChange={(event) => {
            onAdd([...(event.target.files ?? [])]);
            // The same photo can be picked again after it was removed.
            event.target.value = '';
          }}
        />
      </label>
      {photos.length > 0 && (
        <ul className="flex flex-col gap-2">
          {photos.map((photo, index) => (
            <li key={photo.photoId} className="flex items-center justify-between gap-2">
              <span>{t('offline.photo', { number: index + 1 })}</span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  onRemove(photo.photoId);
                }}
              >
                {t('offline.removePhoto', { number: index + 1 })}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
