import { useTranslation } from 'react-i18next';
import type { useFileUpload } from './use-file-upload';

/** What the upload is doing, said aloud to a screen reader too. */
export function UploadNote({ upload }: { readonly upload: ReturnType<typeof useFileUpload> }) {
  const { t } = useTranslation('authority');
  const words = upload.isUploading ? 'uploading' : upload.problem;
  return (
    <p role="status" className="mt-2 text-sm text-text-muted">
      {words ? t(words) : ''}
    </p>
  );
}
