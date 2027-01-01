import { MAX_STRUCTURE_UPLOAD_BYTES } from '@pm/contracts';
import { useParams } from '@tanstack/react-router';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isTransient } from '../../api/query-client';
import { Button, buttonStyles, ErrorState, PageHeader, Skeleton } from '../../components/ui';
import { useCompanyCan } from '../../shell/company-permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useSignedInUser } from '../auth/session-context';
import { useRegisteredProjects } from './queries';
import { useStructureImport } from './structure-queries';
import { FaultList, PreviewCard } from './structure-result';

/** Built by scripts/make_structure_template.py; its code columns are formatted as text. */
const TEMPLATE = `${import.meta.env.BASE_URL}templates/work-packages-and-places.xlsx`;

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
  const { preview, confirm, lookUp } = useStructureImport(useSignedInUser(), projectId);
  // The bytes that were checked are the bytes that are imported.
  const [content, setContent] = useState<string>();
  const [file, setFile] = useState<File>();
  const [isAsked, setAsked] = useState(false);
  const [checks, setChecks] = useState(0);
  // A new input for a new start: a file input cannot be cleared through its value.
  const [round, setRound] = useState(0);
  const result = useRef<HTMLDivElement>(null);
  const done = useRef<HTMLParagraphElement>(null);
  const isTooLarge = file !== undefined && file.size > MAX_STRUCTURE_UPLOAD_BYTES;

  const forget = () => {
    preview.reset();
    confirm.reset();
    lookUp.reset();
  };
  const check = async () => {
    setAsked(true);
    if (!file || isTooLarge || preview.isPending) return;
    const read = await base64Of(file);
    setContent(read);
    setChecks((now) => now + 1);
    forget();
    preview.mutate(read);
  };
  const startAgain = () => {
    setFile(undefined);
    setContent(undefined);
    setAsked(false);
    forget();
    setRound((now) => now + 1);
  };

  const found = preview.data;
  const changesOf = (one: NonNullable<typeof found>) => one.added + one.renamed + one.companiesSet;
  // An import without an answer: what the project has now says what happened.
  const isLost = confirm.error !== null && isTransient(confirm.error);
  const now = isLost ? lookUp.data : undefined;
  const wasDone = now?.faultCount === 0 && changesOf(now) === 0;
  const isOver = confirm.data !== undefined || wasDone;

  // What the file would do, or what happened, takes the keyboard when it arrives.
  useEffect(() => {
    result.current?.focus();
  }, [found]);
  useEffect(() => {
    if (isOver) done.current?.focus();
  }, [isOver]);

  const said = () => {
    if (confirm.data) return t('structure.done', confirm.data);
    if (isLost) {
      if (wasDone) return t('structure.wasDone');
      if (now) return t('structure.notDone');
      return lookUp.isError ? t('structure.unknown') : t('structure.lookingUp');
    }
    if (!found) return '';
    return found.faultCount > 0 ? t('structure.checkedFaults') : t('structure.checked');
  };
  // Seen where it is the only account of what happened; otherwise the card below says it.
  const isSeen = isOver || isLost;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      {/* One live region for the whole page, there before it has anything to say. */}
      <p role="status" ref={done} tabIndex={-1} className={isSeen ? undefined : 'sr-only'}>
        {said()}
      </p>
      {isOver ? (
        <div>
          <Button variant="secondary" onClick={startAgain}>
            {t('structure.again')}
          </Button>
        </div>
      ) : (
        <>
          <div>
            <a href={TEMPLATE} download className={buttonStyles('secondary')}>
              {t('structure.template')}
            </a>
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
                forget();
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
          {found && (
            // The card inside is the region, named by its heading.
            <div ref={result} tabIndex={-1}>
              {found.faultCount > 0 ? (
                <FaultList found={found} />
              ) : (
                <PreviewCard found={found}>
                  {changesOf(found) === 0 ? (
                    <p>{t('structure.nothing')}</p>
                  ) : (
                    <div className="flex flex-col items-start gap-3">
                      <p>{t('structure.confirmNote')}</p>
                      {confirm.error !== null && !isLost && (
                        <ErrorState title={t('failed')} error={confirm.error} headingLevel={3} />
                      )}
                      <Button
                        isLoading={confirm.isPending || lookUp.isPending}
                        onClick={() => {
                          if (content !== undefined && !confirm.isPending) {
                            confirm.mutate({ content, check: checks });
                          }
                        }}
                      >
                        {t('structure.confirm')}
                      </Button>
                    </div>
                  )}
                </PreviewCard>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
