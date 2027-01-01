import { listDrawingsRoute } from '@pm/contracts';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { unexpectedAnswer } from '../../../api/answers';
import { useApiClient } from '../../../api/api-client-context';
import { projectQueryKeys } from '../../../api/query-keys';
import { Button } from '../../../components/ui';
import { useSignedInUser } from '../../auth/session-context';
import type { SheetFields } from '../use-upload-drawings';
import type { TitleBlock } from './read';

const DRAWING_PATH = '/projects/$projectId/document-control/drawings/$drawingId';

/** The drawing of the register that has this number, when one does. */
function useRegistered(projectId: string, number: string | undefined) {
  const client = useApiClient();
  const user = useSignedInUser();
  const { data } = useQuery({
    queryKey: [...projectQueryKeys.detail(user, projectId), 'drawing-number', number],
    enabled: number !== undefined,
    queryFn: async ({ signal }) => {
      const { data: page, status } = await client.call(listDrawingsRoute, {
        signal,
        params: { projectId },
        query: { q: number },
      });
      if (!('page' in page)) throw unexpectedAnswer(listDrawingsRoute.operationId, status);
      const wanted = number?.toLowerCase();
      // By our number, or by the one printed on the sheet of a drawing given to this company.
      return (
        page.data.find((row) =>
          [row.ref, row.sheetNumber].some((held) => held?.toLowerCase() === wanted),
        ) ?? null
      );
    },
  });
  return data;
}

/**
 * What the title block of the chosen file says. It is an offer: the title is taken over only on a
 * press, and nothing typed is replaced by itself.
 */
export function TitleBlockOffer({
  projectId,
  block,
  title,
  isLocked,
  onUseTitle,
  sheet,
  onUseSheet,
}: {
  readonly projectId: string;
  /** Nothing is shown until something was found. */
  readonly block: TitleBlock | null | undefined;
  /** What the title field holds now. */
  readonly title: string;
  readonly isLocked: boolean;
  readonly onUseTitle: (title: string) => void;
  /** What the number and revision fields hold now. */
  readonly sheet: SheetFields;
  readonly onUseSheet: (sheet: SheetFields) => void;
}) {
  const { t } = useTranslation('document-control');
  const { number, title: read, revision, scale } = block?.values ?? {};
  const registered = useRegistered(projectId, number);
  if (!block) return null;
  // Each field is filled only on a press, and only with what was read.
  const offered = { number: number ?? sheet.number, revision: revision ?? sheet.revision };
  const isNew = offered.number !== sheet.number || offered.revision !== sheet.revision;
  const facts = [
    { key: 'number', value: number },
    { key: 'revision', value: revision },
    { key: 'scale', value: scale },
    { key: 'sheet', value: block.paper },
  ] as const;
  return (
    <div className="flex flex-col items-start gap-2 text-sm">
      <p className="text-text-muted">
        {t('add.read.from', { files: block.from.map((source) => source.toUpperCase()).join(', ') })}
      </p>
      {read !== undefined && (
        <div className="flex flex-wrap items-center gap-2">
          <p>
            {t('add.read.title')} <bdi className="font-medium">{read}</bdi>
          </p>
          {read !== title && !isLocked && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                onUseTitle(read);
              }}
            >
              {t('add.read.useTitle')}
            </Button>
          )}
        </div>
      )}
      <dl className="flex flex-wrap gap-x-5 gap-y-1">
        {facts.map(({ key, value }) =>
          value === undefined ? null : (
            <div key={key} className="flex gap-1">
              <dt className="text-text-muted">{t(`add.read.${key}`)}</dt>
              <dd>
                <bdi dir="ltr">{value}</bdi>
              </dd>
            </div>
          ),
        )}
      </dl>
      {isNew && !isLocked && (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            onUseSheet(offered);
          }}
        >
          {t('add.read.useSheet')}
        </Button>
      )}
      {number !== undefined && <p className="text-text-muted">{t('add.read.ownNumber')}</p>}
      {/* Said before sending; once this drawing is registered, it would find itself. */}
      {registered && !isLocked && (
        <p role="alert" className="font-medium text-critical">
          {t('add.read.exists')}{' '}
          <Link
            to={DRAWING_PATH}
            params={{ projectId, drawingId: registered.id }}
            className="whitespace-nowrap underline"
          >
            {t('add.read.open', { number: registered.ref })}
          </Link>
        </p>
      )}
    </div>
  );
}
