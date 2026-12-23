import type { SubmittalDetail, UpdateSubmittalRequest } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { titleField } from '../document-control/drawing-files';
import type { TitleBlock } from '../document-control/title-block/read';
import { CommandError } from './command-error';
import { useUpdateSubmittal } from './submittal-queries';

/**
 * What the title block of the chosen drawing says. It is an offer: nothing is taken over without a
 * press.
 */
export function DrawingFacts({
  projectId,
  submittal,
  block,
}: {
  readonly projectId: string;
  readonly submittal: SubmittalDetail;
  readonly block: TitleBlock | null | undefined;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const update = useUpdateSubmittal(user, projectId);
  if (!block) return null;
  const { number, title, revision } = block.values;
  const take = (body: UpdateSubmittalRequest) => {
    update.mutate({ submittal, body });
  };
  const facts = [
    {
      key: 'number',
      value: number,
      use:
        number === undefined || number === submittal.drawingRef
          ? undefined
          : { label: t('submittals.files.useNumber'), body: { drawingRef: number } },
    },
    {
      key: 'title',
      value: title,
      use:
        title === undefined || title === submittal.titleEn || title === submittal.titleAr
          ? undefined
          : { label: t('add.read.useTitle'), body: titleField(title) },
    },
    { key: 'revision', value: revision, use: undefined },
  ] as const;
  return (
    <div className="flex flex-col items-start gap-2 text-sm">
      <p className="text-text-muted">
        {t('add.read.from', { files: block.from.map((source) => source.toUpperCase()).join(', ') })}
      </p>
      <dl className="flex flex-col items-start gap-1">
        {facts.map(({ key, value, use }) =>
          value === undefined ? null : (
            <div key={key} className="flex flex-wrap items-center gap-2">
              <dt className="text-text-muted">{t(`add.read.${key}`)}</dt>
              <dd className="flex flex-wrap items-center gap-2">
                <bdi>{value}</bdi>
                {use && (
                  <Button
                    variant="secondary"
                    size="sm"
                    isLoading={update.isPending}
                    onClick={() => {
                      take(use.body);
                    }}
                  >
                    {use.label}
                  </Button>
                )}
              </dd>
            </div>
          ),
        )}
      </dl>
      {update.error && <CommandError error={update.error} />}
    </div>
  );
}
