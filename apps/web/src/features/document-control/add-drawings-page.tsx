import type { DrawingOptions, DrawingType } from '@pm/contracts';
import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Card,
  ErrorState,
  PageHeader,
  Select,
  Skeleton,
  TextField,
} from '../../components/ui';
import { NotFoundPage } from '../../routes/not-found-page';
import { useCan } from '../../shell/permissions';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useDrawingOptions } from './add-queries';
import { DISCIPLINE_CODES, DISCIPLINES, type Discipline } from './disciplines';
import { addFiles, groupFiles, type Grouped } from './drawing-files';
import { ChosenFiles, FilePicker } from './file-picker';
import { JobStatus } from './job-status';
import { TitleBlockOffer } from './title-block/suggestion';
import { useTitleBlocks } from './title-block/use-title-blocks';
import { NO_SHEET_FIELDS, SheetFieldInputs } from './sheet-fields';
import { useUploadDrawings, type NewDrawingFields, type UploadJob } from './use-upload-drawings';

/** New drawings, several at once: what they share, then one title and one or two files each. */
export function AddDrawingsPage() {
  const { t } = useTranslation('document-control');
  useDocumentTitle(t('add.title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const can = useCan();
  const mayAdd = can('drawing:create');
  const options = useDrawingOptions(user, projectId, mayAdd);

  if (!mayAdd) return <NotFoundPage />;
  return (
    <>
      <PageHeader
        title={t('add.title')}
        breadcrumbs={[
          { label: t('register.title'), to: `/projects/${projectId}/document-control` },
        ]}
      />
      {options.data ? (
        <AddForm projectId={projectId} options={options.data} />
      ) : options.error ? (
        <ErrorState
          title={t('add.optionsFailed')}
          error={options.error}
          onRetry={() => void options.refetch()}
        />
      ) : (
        <Skeleton />
      )}
    </>
  );
}

function AddForm({
  projectId,
  options,
}: {
  readonly projectId: string;
  readonly options: DrawingOptions;
}) {
  const { t, i18n } = useTranslation('document-control');
  const user = useSignedInUser();
  const { states, sent, isDone, isRunning, upload } = useUploadDrawings(user, projectId);
  const [discipline, setDiscipline] = useState<Discipline>();
  const [type, setType] = useState<DrawingType | undefined>(
    options.drawingTypes.length === 1 ? options.drawingTypes[0] : undefined,
  );
  const [location, setLocation] = useState('');
  const [reason, setReason] = useState(t('add.firstIssue'));
  const [files, setFiles] = useState<readonly File[]>([]);
  const [titles, setTitles] = useState<Readonly<Record<string, string>>>({});
  const [isTried, setTried] = useState(false);
  const [sheets, setSheets] = useState<Readonly<Record<string, typeof NO_SHEET_FIELDS>>>({});
  const headingId = useId();
  const grouped: Grouped = useMemo(
    () => groupFiles(files, options.acceptsDxf),
    [files, options.acceptsDxf],
  );
  const blocks = useTitleBlocks(grouped.groups);
  const jobs: UploadJob[] = grouped.groups.map((group) => ({
    id: group.stem.toLowerCase(),
    title: (titles[group.stem.toLowerCase()] ?? '').trim(),
    files: group.files,
    sheet: sheets[group.stem.toLowerCase()] ?? NO_SHEET_FIELDS,
  }));
  const fields: NewDrawingFields | undefined =
    discipline && type && reason.trim()
      ? {
          // The project's own short code, as the register's filter knows it.
          disciplineCode: DISCIPLINE_CODES[discipline][2] ?? DISCIPLINE_CODES[discipline][0],
          drawingType: type,
          reasonForIssue: reason.trim(),
          ...(location ? { locationNodeId: location } : {}),
        }
      : undefined;
  // A file name is only offered as a title: the person takes it over by pressing for it.
  const fileNames = new Map(grouped.groups.map((group) => [group.stem.toLowerCase(), group.stem]));
  const waiting = jobs.filter((job) => !isDone(job));
  const remove = (gone: File) => {
    setFiles((current) => current.filter((file) => file !== gone));
  };
  /** Once the drawing is registered, its title is the register's. */
  const isRegistered = (id: string) => {
    const state = states[id];
    return state !== undefined && state.state !== 'running' && state.drawingId !== undefined;
  };

  const send = (chosen: readonly UploadJob[]) => {
    setTried(true);
    if (!fields || chosen.some((job) => job.title === '')) return;
    void upload(chosen, fields);
  };
  const missing = (value: unknown) => (isTried && !value ? t('add.needed') : undefined);

  return (
    <form
      noValidate
      className="flex max-w-3xl flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!isRunning) send(waiting);
      }}
    >
      <Card>
        <div className="grid gap-4 md:grid-cols-2">
          <Select
            label={t('add.discipline')}
            placeholder={t('add.choose')}
            options={DISCIPLINES.map((value) => ({ value, label: t(`discipline.${value}`) }))}
            value={discipline ?? ''}
            error={missing(discipline)}
            disabled={isRunning}
            onChange={(event) => {
              setDiscipline(DISCIPLINES.find((value) => value === event.target.value));
            }}
          />
          <Select
            label={t('add.type')}
            placeholder={t('add.choose')}
            options={options.drawingTypes.map((value) => ({ value, label: t(`type.${value}`) }))}
            value={type ?? ''}
            error={missing(type)}
            disabled={isRunning}
            onChange={(event) => {
              setType(options.drawingTypes.find((value) => value === event.target.value));
            }}
          />
          <Select
            label={t('add.location')}
            placeholder={t('add.wholeProject')}
            options={options.locations.map((place) => ({
              value: place.id,
              label: `${place.path.slice(1)} · ${
                i18n.resolvedLanguage === 'ar' ? (place.nameAr ?? place.nameEn) : place.nameEn
              }`,
            }))}
            value={location}
            disabled={isRunning}
            onChange={(event) => {
              setLocation(event.target.value);
            }}
          />
          <TextField
            label={t('add.reason')}
            value={reason}
            error={missing(reason.trim())}
            disabled={isRunning}
            onChange={(event) => {
              setReason(event.target.value);
            }}
          />
        </div>
      </Card>
      <FilePicker
        acceptsDxf={options.acceptsDxf}
        refused={grouped.refused}
        isDisabled={isRunning}
        onChoose={(chosen) => {
          setFiles((current) => addFiles(current, chosen));
        }}
        onRemove={remove}
      />
      {jobs.length > 0 && (
        <section aria-labelledby={headingId} className="flex flex-col gap-3">
          <h2 id={headingId} className="text-lg font-medium">
            {t('add.drawings', { count: jobs.length })}
          </h2>
          <ul className="flex flex-col gap-3">
            {jobs.map((job) => (
              <li
                key={job.id}
                className="flex flex-col gap-2 rounded-card border border-card-line bg-surface p-4"
              >
                <TextField
                  label={t('add.drawingTitle')}
                  value={titles[job.id] ?? ''}
                  error={missing(job.title)}
                  disabled={isRunning || isRegistered(job.id)}
                  onChange={(event) => {
                    setTitles((current) => ({ ...current, [job.id]: event.target.value }));
                  }}
                />
                {!titles[job.id]?.trim() && !isRegistered(job.id) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="self-start"
                    disabled={isRunning}
                    onClick={() => {
                      const name = fileNames.get(job.id) ?? '';
                      setTitles((current) => ({ ...current, [job.id]: name }));
                    }}
                  >
                    {t('add.useFileName', { name: fileNames.get(job.id) })}
                  </Button>
                )}
                <ChosenFiles
                  files={job.files}
                  sent={sent}
                  isDisabled={isRunning}
                  onRemove={remove}
                />
                <SheetFieldInputs
                  value={job.sheet ?? NO_SHEET_FIELDS}
                  isDisabled={isRunning || isRegistered(job.id)}
                  onChange={(value) => {
                    setSheets((current) => ({ ...current, [job.id]: value }));
                  }}
                />
                <TitleBlockOffer
                  projectId={projectId}
                  block={blocks[job.id]}
                  title={titles[job.id] ?? ''}
                  isLocked={isRunning || isRegistered(job.id)}
                  sheet={job.sheet ?? NO_SHEET_FIELDS}
                  onUseSheet={(value) => {
                    setSheets((current) => ({ ...current, [job.id]: value }));
                  }}
                  onUseTitle={(read) => {
                    setTitles((current) => ({ ...current, [job.id]: read }));
                  }}
                />
                <JobStatus
                  projectId={projectId}
                  state={
                    states[job.id]?.state === 'done' && !isDone(job) ? undefined : states[job.id]
                  }
                  isConverting={job.files.every((file) => /\.dxf$/i.test(file.name))}
                  onRetry={() => {
                    send([job]);
                  }}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
      {waiting.length > 0 && (
        <div>
          <Button type="submit" isLoading={isRunning}>
            {t('add.send', { count: waiting.length })}
          </Button>
        </div>
      )}
    </form>
  );
}
