import { MAX_STRUCTURE_UPLOAD_BYTES, type StructureFault } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  buttonStyles,
  Card,
  DataTable,
  ErrorState,
  PageHeader,
  Skeleton,
  type DataTableColumn,
} from '../../components/ui';
import { useCompanyCan } from '../../shell/company-permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useSignedInUser } from '../auth/session-context';
import { useRegisteredProjects, useStructureImport } from './queries';
import { downloadTemplate } from './structure-template';

/** The words of each code; i18next reads an underscore in a key as a plural or a context. */
const FAULT_WORDS = {
  UNREADABLE: 'structure.fault.unreadable',
  EMPTY_FILE: 'structure.fault.emptyFile',
  UNKNOWN_COLUMN: 'structure.fault.unknownColumn',
  MISSING_COLUMN: 'structure.fault.missingColumn',
  REPEATED_COLUMN: 'structure.fault.repeatedColumn',
  TOO_MANY_ROWS: 'structure.fault.tooManyRows',
  VALUE_COUNT: 'structure.fault.valueCount',
  DUPLICATE_ROW: 'structure.fault.duplicateRow',
  BAD_CODE: 'structure.fault.badCode',
  BAD_PARENT: 'structure.fault.badParent',
  TOO_DEEP: 'structure.fault.tooDeep',
  BAD_NODE_TYPE: 'structure.fault.badNodeType',
  NAME_REQUIRED: 'structure.fault.nameRequired',
  NAME_TOO_LONG: 'structure.fault.nameTooLong',
  COMPANY_ON_LOCATION: 'structure.fault.companyOnLocation',
  TYPE_CHANGE: 'structure.fault.typeChange',
  UNKNOWN_PARENT: 'structure.fault.unknownParent',
  BAD_NESTING: 'structure.fault.badNesting',
  UNKNOWN_COMPANY: 'structure.fault.unknownCompany',
  AMBIGUOUS_COMPANY: 'structure.fault.ambiguousCompany',
  NOT_CONTRACTOR: 'structure.fault.notContractor',
  MEASURED_COMPANY: 'structure.fault.measuredCompany',
  MEASURED_PARENT: 'structure.fault.measuredParent',
} as const satisfies Record<StructureFault['code'], string>;

async function base64Of(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function StructurePage() {
  const { t } = useTranslation('setup');
  const { projectId = '' }: { projectId?: string } = useParams({ strict: false });
  const user = useSignedInUser();
  const can = useCompanyCan();
  const projects = useRegisteredProjects(user);
  const project = projects.data?.find((one) => one.id === projectId);
  useDocumentTitle(t('structure.title'));
  const breadcrumbs = [
    { label: t('projects.title'), to: '/set-up/projects' },
    { label: project?.name ?? '', to: `/set-up/projects/${projectId}` },
    { label: t('structure.title') },
  ];

  if (projects.isPending) return <Skeleton />;
  return (
    <>
      <PageHeader
        title={t('structure.title')}
        breadcrumbs={breadcrumbs}
        description={t('structure.lead')}
      />
      {project && can('project:edit') ? (
        <Import key={projectId} projectId={projectId} />
      ) : (
        <p>{t('project.notFound')}</p>
      )}
    </>
  );
}

function Import({ projectId }: { readonly projectId: string }) {
  const { t } = useTranslation('setup');
  const input = useId();
  const { preview, confirm } = useStructureImport(useSignedInUser(), projectId);
  // The bytes that were checked are the bytes that are imported.
  const [content, setContent] = useState<string>();
  const [file, setFile] = useState<File>();
  const [isAsked, setAsked] = useState(false);
  // A new input for a new start: a file input cannot be cleared through its value.
  const [round, setRound] = useState(0);
  const isTooLarge = file !== undefined && file.size > MAX_STRUCTURE_UPLOAD_BYTES;

  const check = async () => {
    setAsked(true);
    if (!file || isTooLarge || preview.isPending) return;
    const read = await base64Of(file);
    setContent(read);
    confirm.reset();
    preview.mutate(read);
  };
  const startAgain = () => {
    setFile(undefined);
    setContent(undefined);
    setAsked(false);
    preview.reset();
    confirm.reset();
    setRound((now) => now + 1);
  };

  const found = preview.data;
  const columns: readonly DataTableColumn<StructureFault>[] = [
    { key: 'row', header: t('structure.row'), cell: (one) => String(one.row) },
    {
      key: 'column',
      header: t('structure.column'),
      cell: (one) => <bdi dir="ltr">{one.column ?? '—'}</bdi>,
    },
    {
      key: 'problem',
      header: t('structure.problem'),
      cell: (one) =>
        t(FAULT_WORDS[one.code], {
          columns: one.params['columns'] ?? '',
          node: one.params['node'] ?? '',
          row: one.params['row'] ?? '',
          type: one.params['type'] ?? '',
        }),
    },
  ];
  const changes = found ? found.added + found.renamed + found.companiesSet : 0;

  if (confirm.data) {
    return (
      <div className="flex flex-col items-start gap-4">
        <p role="status">{t('structure.done', confirm.data)}</p>
        <Button variant="secondary" onClick={startAgain}>
          {t('structure.again')}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div>
        <Button variant="secondary" onClick={downloadTemplate}>
          {t('structure.template')}
        </Button>
      </div>
      <div className="flex flex-col items-start gap-3">
        {/* The browser words its own file control in its own language, so it is drawn here. */}
        <input
          key={round}
          id={input}
          type="file"
          accept=".csv,.xlsx"
          aria-describedby={`${input}-name`}
          className="peer sr-only"
          onChange={(event) => {
            setFile(event.target.files?.[0]);
            preview.reset();
            confirm.reset();
          }}
        />
        <label
          htmlFor={input}
          className={`${buttonStyles('secondary')} cursor-pointer peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-(--color-focus)`}
        >
          {t('structure.choose')}
        </label>
        <p id={`${input}-name`} className="text-sm break-all text-text-muted">
          {file ? <bdi>{file.name}</bdi> : t('structure.noFile')}
        </p>
        {isAsked && !file && (
          <p role="alert" className="text-sm text-critical">
            {t('structure.missing')}
          </p>
        )}
        {isTooLarge && (
          <p role="alert" className="text-sm text-critical">
            {t('structure.tooLarge')}
          </p>
        )}
        <Button isLoading={preview.isPending} onClick={() => void check()}>
          {t('structure.check')}
        </Button>
      </div>
      {preview.error !== null && (
        <ErrorState title={t('failed')} error={preview.error} headingLevel={2} />
      )}
      {found && found.faultCount > 0 && (
        <Card title={t('structure.faults')}>
          {found.faultCount > found.faults.length && (
            <p>{t('structure.more', { shown: found.faults.length, total: found.faultCount })}</p>
          )}
          <DataTable
            caption={t('structure.faultsCaption')}
            isCaptionHidden
            columns={columns}
            rows={found.faults}
            getRowId={(one) => `${String(one.row)}-${one.column ?? ''}-${one.code}`}
          />
        </Card>
      )}
      {found?.faultCount === 0 && (
        <Card title={t('structure.preview')}>
          <dl className="mb-4 grid grid-cols-[1fr_auto] gap-x-6 gap-y-1">
            {(
              ['added', 'renamed', 'companiesSet', 'leavesWithoutCompany', 'notInFile'] as const
            ).map((key) => (
              <div key={key} className="contents">
                <dt>{t(`structure.${key}`)}</dt>
                <dd className="text-end tabular-nums">{found[key]}</dd>
              </div>
            ))}
          </dl>
          {changes === 0 ? (
            <p>{t('structure.nothing')}</p>
          ) : (
            <div className="flex flex-col items-start gap-3">
              <p>{t('structure.confirmNote')}</p>
              {confirm.error !== null && (
                <ErrorState title={t('failed')} error={confirm.error} headingLevel={3} />
              )}
              <Button
                isLoading={confirm.isPending}
                onClick={() => {
                  if (content !== undefined && !confirm.isPending) confirm.mutate(content);
                }}
              >
                {t('structure.confirm')}
              </Button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
