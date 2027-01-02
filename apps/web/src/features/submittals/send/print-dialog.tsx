import type { Print, SubmittalDetail } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog } from '../../../components/ui';
import { CommandError } from '../command-error';
import { FileChoice } from './file-choice';
import { useCreatePrint } from './print-queries';
import { sendableFiles } from './send-files';

/** What is handed over on paper, chosen once and recorded. */
export function PrintDialog({
  projectId,
  submittal,
  onClose,
  onPrinted,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
  readonly onClose: () => void;
  readonly onPrinted: (print: Print) => void;
}) {
  const { t } = useTranslation('document-control');
  const create = useCreatePrint(projectId, submittal.id);
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const files = sendableFiles(submittal);
  const chosen = files.filter((file) => !unticked.has(file.id));
  return (
    <Dialog
      isOpen
      title={t('submittals.print.title')}
      onClose={onClose}
      hasEntries={unticked.size > 0}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('submittals.send.cancel')}
          </Button>
          <Button
            disabled={chosen.length === 0}
            isLoading={create.isPending}
            onClick={() => {
              create.mutate(
                { revisionNo: submittal.revisionNo, attachmentIds: chosen.map((file) => file.id) },
                { onSuccess: onPrinted },
              );
            }}
          >
            {t('submittals.print.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <FileChoice files={files} unticked={unticked} onChange={setUnticked} />
        <p className="text-sm text-text-muted">{t('submittals.print.body')}</p>
        {create.error && <CommandError error={create.error} />}
      </div>
    </Dialog>
  );
}
