import {
  type DocumentCheck,
  REVEAL_REASONS,
  type RevealReason,
  type ScanResponse,
} from '@pm/contracts';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  Dialog,
  ErrorState,
  FileField,
  Select,
  Skeleton,
  type BadgeTone,
} from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { saveFile } from '../document-control/file-access';
import { useCompany, type Paper, type PaperOwner } from './queries';
import { useScans } from './scan-queries';
import { usePaperWords } from './words';

const TONE: Readonly<Record<ScanResponse['status'], BadgeTone>> = {
  pending_upload: 'neutral',
  quarantined: 'info',
  clean: 'success',
  infected: 'danger',
  scan_failed: 'warning',
  rejected: 'danger',
  deleted: 'neutral',
};

/** The scanned copies of one paper. A current or draft paper takes and loses files. */
export function ScanDialog({
  owner,
  paper,
  mayAdd,
  mayRemove,
  onClose,
}: {
  readonly owner: PaperOwner;
  readonly paper: Paper;
  readonly mayAdd: boolean;
  readonly mayRemove: boolean;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('company-papers');
  const words = usePaperWords();
  const { may } = useCompany();
  const format = useFormatters();
  const scans = useScans(owner, paper.id);
  const isPerson = owner !== 'company';
  const mayOpen = !isPerson || may('worker:view_identity');
  const isCurrent = paper.state === 'draft' || paper.state === 'submitted';
  const [reason, setReason] = useState<RevealReason>();
  const [isReasonMissing, setReasonMissing] = useState(false);
  const [removing, setRemoving] = useState<string>();

  const download = (scanId: string) => {
    if (isPerson && reason === undefined) {
      setReasonMissing(true);
      return;
    }
    scans.open.mutate(
      { scanId, ...(isPerson && reason !== undefined ? { reasonCode: reason } : {}) },
      { onSuccess: saveFile },
    );
  };
  const files = scans.list.data?.items;
  const hasClean = files?.some((file) => file.status === 'clean') === true;

  return (
    <Dialog
      isOpen
      onClose={onClose}
      title={t('scan.title', { type: words.typeName(paper.documentTypeId) })}
      description={t('scan.description')}
      footer={
        <Button variant="secondary" onClick={onClose}>
          {t('scan.close')}
        </Button>
      }
    >
      {scans.list.error && !files ? (
        <ErrorState
          title={t('scan.loadFailed')}
          error={scans.list.error}
          onRetry={() => void scans.list.refetch()}
          headingLevel={3}
        />
      ) : !files ? (
        <Skeleton />
      ) : files.length === 0 ? (
        <p className="text-text-muted">{t('scan.none')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-divider">
          {files.map((file) => (
            <li key={file.id} className="flex flex-col gap-2 py-2">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 break-all">
                  <bdi className="block">{file.filename}</bdi>
                  <span className="block text-xs text-text-muted">
                    {format.date(new Date(file.createdAt))}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-2">
                  <Badge tone={TONE[file.status]}>
                    {file.refusalReason === 'encrypted'
                      ? t('scan.encrypted')
                      : t(`scan.status.${file.status}`)}
                  </Badge>
                  {mayOpen && file.status === 'clean' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label={t('scan.downloadName', { name: file.filename })}
                      disabled={scans.open.isPending}
                      onClick={() => {
                        download(file.id);
                      }}
                    >
                      {t('scan.download')}
                    </Button>
                  )}
                  {mayRemove && isCurrent && removing !== file.id && (
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label={t('scan.removeName', { name: file.filename })}
                      onClick={() => {
                        scans.remove.reset();
                        setRemoving(file.id);
                      }}
                    >
                      {t('scan.remove')}
                    </Button>
                  )}
                </span>
              </span>
              {removing === file.id && (
                <span role="alert" className="flex flex-wrap items-center gap-2">
                  <span className="w-full font-medium">{t('scan.removeAsk')}</span>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setRemoving(undefined);
                    }}
                  >
                    {t('scan.keep')}
                  </Button>
                  <Button
                    size="sm"
                    isLoading={scans.remove.isPending}
                    onClick={() => {
                      scans.remove.mutate(file.id, {
                        onSuccess: () => {
                          setRemoving(undefined);
                        },
                      });
                    }}
                  >
                    {t('scan.removeConfirm')}
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {scans.list.data?.check && <CheckNote check={scans.list.data.check} isPerson={isPerson} />}
      {isPerson && mayOpen && hasClean && (
        <>
          <Select
            label={t('scan.reason')}
            placeholder={t('choose')}
            value={reason ?? ''}
            error={isReasonMissing && reason === undefined ? t('scan.reasonNeeded') : undefined}
            options={REVEAL_REASONS.map((each) => ({
              value: each,
              label: t(`scan.reasons.${each}`),
            }))}
            onChange={(event) => {
              setReason(REVEAL_REASONS.find((each) => each === event.target.value));
              scans.open.reset();
            }}
          />
          <p className="text-sm text-text-muted">{t('scan.reasonHint')}</p>
        </>
      )}
      {scans.open.error && (
        <ErrorState title={t('scan.downloadFailed')} error={scans.open.error} headingLevel={3} />
      )}
      {scans.remove.error && (
        <ErrorState title={t('scan.removeFailed')} error={scans.remove.error} headingLevel={3} />
      )}
      {mayAdd && isCurrent && <AddScan scans={scans} />}
    </Dialog>
  );
}

/** What the automatic comparison found. A note only: nothing here stops anyone (L-057). */
function CheckNote({
  check,
  isPerson,
}: {
  readonly check: DocumentCheck;
  readonly isPerson: boolean;
}) {
  const { t } = useTranslation('company-papers');
  // Of a sealed number only the ending is compared, and the words say so.
  const sentence = {
    pending: 'pending',
    not_run: 'notRun',
    done: isPerson ? 'doneEnding' : 'done',
  } as const;
  return (
    <div role="status" className="rounded-md border border-divider p-3 text-sm">
      {check.differs.length > 0 ? (
        <>
          <p className="font-medium">{t('scan.check.differs')}</p>
          <ul className="list-inside list-disc">
            {check.differs.map((field) => (
              <li key={field}>
                {t(`scan.check.fields.${field === 'number' && isPerson ? 'numberEnding' : field}`)}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-text-muted">{t(`scan.check.${sentence[check.state]}`)}</p>
      )}
    </div>
  );
}

function AddScan({ scans }: { readonly scans: ReturnType<typeof useScans> }) {
  const { t } = useTranslation('company-papers');
  const [file, setFile] = useState<File>();
  const [isTried, setTried] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const percent = scans.sent === undefined ? undefined : Math.round(scans.sent * 100);

  return (
    <form
      noValidate
      className="flex flex-col items-start gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (!file) return;
        scans.add.mutate(file, {
          onSuccess: () => {
            setFile(undefined);
            setTried(false);
            if (input.current) input.current.value = '';
          },
        });
      }}
    >
      <FileField
        label={t('scan.choose')}
        fileName={file?.name}
        noFile={t('scan.noFile')}
        error={isTried && !file ? t('scan.needed') : undefined}
        disabled={scans.add.isPending}
        inputRef={input}
        onChoose={(chosen) => {
          setFile(chosen);
          scans.add.reset();
        }}
      />
      {percent !== undefined && (
        <div role="status" className="flex w-full flex-col gap-1 text-sm">
          <span>{percent < 100 ? t('scan.sending', { percent }) : t('scan.confirming')}</span>
          <progress
            aria-label={t('scan.progress')}
            className="h-2 w-full accent-accent"
            max={100}
            value={percent}
          />
        </div>
      )}
      {scans.add.error && (
        <ErrorState
          title={t('scan.failed')}
          description={t('scan.failedBody')}
          error={scans.add.error}
          headingLevel={3}
        />
      )}
      <Button type="submit" variant="secondary" isLoading={scans.add.isPending}>
        {t('scan.upload')}
      </Button>
    </form>
  );
}
