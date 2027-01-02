import {
  exportImportedProgrammeRoute,
  exportProgrammeBaselineRoute,
  exportProgrammeMspRoute,
  exportProgrammeXerRoute,
  PROGRAMME_CODE_PAGES,
  type Programme,
  type ProgrammeCodePage,
  type ProgrammeImport,
} from '@pm/contracts';
import { useId, useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, ErrorState, Select } from '../../components/ui';
import { useCan } from '../../shell/permissions';
import { useSignedInUser } from '../auth/session-context';
import { useName } from './names';
import { PROGRAMME_PERMISSIONS } from './permissions';
import { useProgrammeImports, useProgrammeNodes } from './queries';
import { reasonKey, warningKey } from './report-reason';
import { useDownload } from './use-download';
import { ScanFailedError, useImportFile } from './use-import';

/** Taking the programme out as a file, and bringing one in. */
export function FilesDialog({
  programme,
  onClose,
}: {
  readonly programme: Programme;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation('programme');
  const can = useCan();
  const download = useDownload(programme.projectId);
  // An own-company view downloads the built file of its activities and brings nothing in.
  const mayImport = can(PROGRAMME_PERMISSIONS.files) && !programme.isOwnCompanyView;
  return (
    <Dialog isOpen onClose={onClose} title={t('files.title')}>
      <div className="grid gap-6">
        {download.error && (
          <ErrorState title={t('files.downloadFailed')} error={download.error} headingLevel={3} />
        )}
        {download.data !== undefined && download.data.alsoNotKept.length > 0 && (
          <p role="status" className="text-sm">
            {t('files.alsoNotKept')}{' '}
            {download.data.alsoNotKept
              .map((code) => {
                const key = warningKey(code);
                return key === undefined ? code : t(key);
              })
              .join(' ')}
          </p>
        )}
        {download.data !== undefined && download.data.notKept.length > 0 && (
          <p role="status" className="text-sm">
            {t('files.notKept', { codes: download.data.notKept.join(', ') })}
          </p>
        )}
        <section aria-labelledby="programme-export">
          <h3 id="programme-export" className="mb-1 font-semibold">
            {t('files.export')}
          </h3>
          <p className="mb-2 text-sm text-text-muted">{t('files.exportHint')}</p>
          <div className="flex flex-wrap gap-3">
            <Button
              variant="secondary"
              onClick={() => {
                download.mutate({ route: exportProgrammeXerRoute, filename: 'programme.xer' });
              }}
            >
              {t('files.xer')}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                download.mutate({ route: exportProgrammeMspRoute, filename: 'programme.xml' });
              }}
            >
              {t('files.xml')}
            </Button>
          </div>
        </section>
        {mayImport && <Baseline download={download} />}
        {mayImport && <Import programme={programme} />}
        {mayImport && <Previous projectId={programme.projectId} download={download} />}
      </div>
    </Dialog>
  );
}

/** The file the planner loads in the progress import, for the consultant's response. */
function Baseline({ download }: { readonly download: ReturnType<typeof useDownload> }) {
  const { t } = useTranslation('programme');
  return (
    <section aria-labelledby="programme-baseline">
      <h3 id="programme-baseline" className="mb-1 font-semibold">
        {t('files.baseline')}
      </h3>
      <p className="mb-2 text-sm text-text-muted">{t('files.baselineHint')}</p>
      <Button
        variant="secondary"
        onClick={() => {
          download.mutate({
            route: exportProgrammeBaselineRoute,
            filename: 'baseline-programme.csv',
          });
        }}
      >
        {t('files.baselineGet')}
      </Button>
    </section>
  );
}

function Import({ programme }: { readonly programme: Programme }) {
  const { t } = useTranslation('programme');
  const user = useSignedInUser();
  const name = useName();
  const id = useId();
  const nodes = useProgrammeNodes(user, programme.projectId);
  const run = useImportFile(user, programme.projectId);
  const [file, setFile] = useState<File>();
  const [nodeId, setNodeId] = useState('');
  const [codePage, setCodePage] = useState<ProgrammeCodePage>();
  // A new form for each file that went in: what was sent is not an unsaved entry any more.
  const [round, setRound] = useState(0);
  const asksCodePage =
    codePage !== undefined || run.data?.report?.refusal === 'FILE_ENCODING_UNKNOWN';
  const chosen = nodeId === '' ? (nodes.data?.[0]?.id ?? '') : nodeId;
  const send = (discardUnmatched: boolean) => {
    if (file === undefined || chosen === '') return;
    run.mutate(
      { file, defaultWbsNodeId: chosen, version: programme.rowVersion, codePage, discardUnmatched },
      {
        onSuccess: (result) => {
          if (result.status !== 'applied') return;
          setRound((last) => last + 1);
          setFile(undefined);
          setCodePage(undefined);
        },
      },
    );
  };
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    send(false);
  };
  return (
    <section aria-labelledby="programme-import">
      <h3 id="programme-import" className="mb-1 font-semibold">
        {t('files.import')}
      </h3>
      <p className="mb-3 text-sm text-text-muted">{t('files.importHint')}</p>
      <form key={round} onSubmit={submit} className="grid gap-3">
        <label htmlFor={id} className="font-medium">
          {t('files.file')}
        </label>
        <input
          id={id}
          type="file"
          accept=".xer,.xml"
          className="min-h-11"
          onChange={(event) => {
            setFile(event.target.files?.[0]);
            setCodePage(undefined);
            run.reset();
          }}
        />
        <Select
          label={t('files.defaultNode')}
          hint={t('files.defaultNodeHint')}
          options={(nodes.data ?? []).map((node) => ({
            value: node.id,
            label: `${node.code} ${name(node)}`,
          }))}
          value={chosen}
          onChange={(event) => {
            setNodeId(event.target.value);
          }}
        />
        {asksCodePage && (
          <Select
            label={t('files.codePage')}
            hint={t('files.codePageHint')}
            placeholder={t('files.codePageChoose')}
            options={PROGRAMME_CODE_PAGES.map((page) => ({
              value: page,
              label: t(`files.codePages.${page}`),
            }))}
            value={codePage ?? ''}
            onChange={(event) => {
              setCodePage(PROGRAMME_CODE_PAGES.find((page) => page === event.target.value));
            }}
          />
        )}
        <div>
          <Button type="submit" disabled={file === undefined} isLoading={run.isPending}>
            {t('files.replace')}
          </Button>
        </div>
      </form>
      <p role="status" className="mt-2 text-sm">
        {run.isPending && t(`files.step.${run.step}`)}
      </p>
      {run.error instanceof ScanFailedError ? (
        <ErrorState title={t(`files.scan.${run.error.outcome}`)} headingLevel={3} />
      ) : (
        run.error && (
          <ErrorState
            title={t('files.importFailed')}
            description={t('saveFailedBody')}
            error={run.error}
            headingLevel={3}
          />
        )
      )}
      {run.data && <Report result={run.data} />}
      {run.data?.report?.refusal === 'PROGRAMME_IMPORT_WOULD_LOSE' && (
        <Button
          variant="secondary"
          className="mt-2"
          isLoading={run.isPending}
          onClick={() => {
            send(true);
          }}
        >
          {t('files.discard')}
        </Button>
      )}
    </section>
  );
}

function Report({ result }: { readonly result: ProgrammeImport }) {
  const { t } = useTranslation(['programme', 'errors']);
  const report = result.report;
  if (report === null) return null;
  const isApplied = result.status === 'applied';
  return (
    <div className="mt-3 rounded-card border border-divider p-3 text-sm" role="status">
      <p className="font-medium">
        {isApplied
          ? t('report.applied', { activities: report.activities, links: report.links })
          : t('report.invalid')}
      </p>
      {report.refusal !== null && <Reason refusal={report.refusal} />}
      {(report.faults.length > 0 || report.warnings.length > 0) && <Lines report={report} />}
    </div>
  );
}

/** Every fault and warning: nobody accepts a loss that was not shown to them. */
function Lines({ report }: { readonly report: NonNullable<ProgrammeImport['report']> }) {
  const { t } = useTranslation('programme');
  return (
    <>
      {report.warnings.length > 0 && (
        <p className="mt-2">{t('report.warnings', { count: report.warnings.length })}</p>
      )}
      <div
        role="region"
        aria-label={t('report.lines')}
        // The list scrolls, so the keyboard has to reach it.
        tabIndex={0}
        className="mt-1 max-h-64 overflow-y-auto rounded-control border border-divider p-2"
      >
        <ul className="list-disc ps-5">
          {report.faults.map((fault, index) => (
            <li key={`fault-${index}`}>
              <bdi dir="ltr">{`${fault.table} ${fault.ref} ${fault.field}`}</bdi>
            </li>
          ))}
          {report.warnings.map((warning, index) => {
            const key = warningKey(warning.code);
            return (
              <li key={index}>
                {key === undefined ? <bdi dir="ltr">{warning.code}</bdi> : t(key)}{' '}
                <bdi dir="ltr">{warning.ref}</bdi>
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}

function Reason({ refusal }: { readonly refusal: string }) {
  const { t } = useTranslation('programme');
  const key = reasonKey(refusal);
  return (
    <p>
      {t('report.refusal')} {key === undefined ? <bdi dir="ltr">{refusal}</bdi> : t(key)}
    </p>
  );
}

function Previous({
  projectId,
  download,
}: {
  readonly projectId: string;
  readonly download: ReturnType<typeof useDownload>;
}) {
  const { t } = useTranslation('programme');
  const user = useSignedInUser();
  const imports = useProgrammeImports(user, projectId);
  const [latest] = imports.data ?? [];
  if (latest === undefined) return null;
  return (
    <section aria-labelledby="programme-written-back">
      <h3 id="programme-written-back" className="mb-1 font-semibold">
        {t('files.writtenBack')}
      </h3>
      <p className="mb-2 text-sm text-text-muted">{t('files.writtenBackHint')}</p>
      <Button
        variant="secondary"
        onClick={() => {
          download.mutate({
            route: exportImportedProgrammeRoute,
            params: { importId: latest.id },
            filename: `programme.${latest.format}`,
          });
        }}
      >
        {t('files.writtenBackGet')}
      </Button>
    </section>
  );
}
