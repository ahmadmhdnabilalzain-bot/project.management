import {
  listAttachmentsRoute,
  listDrawingsRoute,
  type AttachmentListResponse,
  type AttachmentResponse,
  type CloseoutItemDetail,
  type Drawing,
  type DrawingPage,
} from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { unexpectedAnswer } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { ErrorState, Skeleton } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { handoverKey } from './queries';
import { useLocalTitle } from './text';

export const RECORD_TYPE = 'closeout_item';
/** A file is scanned before it can go into a round. */
const CHECK_POLL_MS = 3000;

/** Not usable yet, but it may become so: a round must not leave without it unnoticed. */
export const isAwaitingCheck = ({ status }: AttachmentResponse): boolean =>
  status === 'quarantined' || status === 'pending_upload' || status === 'scan_failed';

/** The files of the item, and for an as-built item the published as-built drawings. */
export function useSubmittable(projectId: string, item: CloseoutItemDetail) {
  const client = useApiClient();
  const key = handoverKey(useSignedInUser(), projectId);
  const files = useQuery({
    queryKey: [...key, 'files', item.id],
    queryFn: async ({ signal }): Promise<AttachmentListResponse> => {
      const { data, status } = await client.call(listAttachmentsRoute, {
        signal,
        params: { projectId },
        query: { recordType: RECORD_TYPE, recordId: item.id, limit: '200' },
      });
      if (!('items' in data)) throw unexpectedAnswer(listAttachmentsRoute.operationId, status);
      return data;
    },
    refetchInterval: (query) =>
      query.state.data?.items.some((file) => file.status === 'quarantined') === true
        ? CHECK_POLL_MS
        : false,
  });
  const drawings = useQuery({
    queryKey: [...key, 'drawings', item.disciplineCode],
    enabled: item.category === 'as_built_drawing',
    queryFn: async ({ signal }): Promise<DrawingPage> => {
      const { data, status } = await client.call(listDrawingsRoute, {
        signal,
        params: { projectId },
        query: {
          'filter[drawingType]': 'as_built',
          'filter[container]': 'published',
          ...(item.disciplineCode === null
            ? {}
            : { 'filter[disciplineCode]': item.disciplineCode }),
          limit: '200',
        },
      });
      if (!('data' in data)) throw unexpectedAnswer(listDrawingsRoute.operationId, status);
      return data;
    },
  });
  return { files, drawings };
}

/** One list of things to tick: loading, failed with a way to try again, or the rows. */
function Choices({
  legend,
  query,
  isCut,
  children,
}: {
  readonly legend: string;
  readonly query: {
    readonly data: unknown;
    readonly error: unknown;
    readonly refetch: () => unknown;
  };
  readonly isCut: boolean;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation('handover');
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      {query.error !== null && (
        <ErrorState
          title={t('errorTitle')}
          error={query.error}
          onRetry={() => void query.refetch()}
          headingLevel={3}
        />
      )}
      {query.error === null && query.data === undefined && <Skeleton />}
      {children}
      {isCut && <p className="text-sm text-text-muted">{t('listCut')}</p>}
    </fieldset>
  );
}

export function FileChoices({
  files,
  chosen,
  onToggle,
  children,
}: {
  readonly files: ReturnType<typeof useSubmittable>['files'];
  readonly chosen: readonly string[];
  readonly onToggle: (id: string) => void;
  /** The way to add another file. */
  readonly children: ReactNode;
}) {
  const { t } = useTranslation('handover');
  return (
    <Choices legend={t('files')} query={files} isCut={files.data?.nextCursor != null}>
      {files.data?.items.map((file) => (
        <label key={file.id} className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            checked={file.status === 'clean' && chosen.includes(file.id)}
            disabled={file.status !== 'clean'}
            onChange={() => {
              onToggle(file.id);
            }}
          />
          <bdi>{file.filename}</bdi>
          {file.status !== 'clean' && (
            <span className="text-sm text-text-muted">{t(`fileStatus.${file.status}`)}</span>
          )}
        </label>
      ))}
      {children}
    </Choices>
  );
}

export function DrawingChoices({
  drawings,
  chosen,
  onToggle,
}: {
  readonly drawings: ReturnType<typeof useSubmittable>['drawings'];
  readonly chosen: readonly string[];
  readonly onToggle: (revisionId: string) => void;
}) {
  const { t } = useTranslation('handover');
  const titleOf = useLocalTitle();
  const rows: readonly Drawing[] = drawings.data?.data ?? [];
  return (
    <Choices legend={t('asBuilt')} query={drawings} isCut={drawings.data?.page.nextCursor != null}>
      {drawings.data?.data.length === 0 && <p className="text-text-muted">{t('noAsBuilt')}</p>}
      {rows.map((drawing) => {
        const revision = drawing.currentRevision;
        if (revision === null) return null;
        return (
          <label key={revision.id} className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={chosen.includes(revision.id)}
              onChange={() => {
                onToggle(revision.id);
              }}
            />
            <bdi dir="ltr">{`${drawing.ref} ${revision.code}`}</bdi>
            <bdi>{titleOf(drawing)}</bdi>
          </label>
        );
      })}
    </Choices>
  );
}
