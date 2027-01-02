import type { BookLineResponse, BookQuery } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, EmptyState, ErrorState, Heading, Skeleton } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { AcceptDialog } from './accept-dialog';
import { ltr } from './ltr';
import { useBookReading } from './queries';

/** The lines the file of one record proposes, each accepted on its own. */
export function BookLines({
  projectId,
  book,
}: {
  readonly projectId: string;
  readonly book: BookQuery;
}) {
  const { t } = useTranslation('document-control');
  const reading = useBookReading(useSignedInUser(), projectId, book);
  const [chosen, setChosen] = useState<BookLineResponse | null>(null);

  if (reading.error) {
    return (
      <ErrorState
        title={t('required.readError')}
        error={reading.error}
        onRetry={() => void reading.refetch()}
        className="mb-6"
      />
    );
  }
  if (!reading.data) return <Skeleton className="mb-6 h-32 w-full" />;
  const { read, truncated, lines } = reading.data;

  return (
    <section aria-labelledby="book-lines" className="mb-8">
      <Heading level={2} id="book-lines" className="mb-2">
        {t('required.fromBook')}
      </Heading>
      {truncated && <p className="mb-2 text-sm text-text-muted">{t('required.truncated')}</p>}
      {lines.length === 0 ? (
        <EmptyState
          headingLevel={3}
          title={t(read ? 'required.noLines' : 'required.notRead')}
          description={t(read ? 'required.noLinesBody' : 'required.notReadBody')}
        />
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {lines.map((line) => (
            <li key={line.key} className="flex flex-wrap items-start justify-between gap-3 p-3">
              <div className="min-w-0 flex-1 basis-64">
                <p className="text-sm text-text-muted">
                  {t('required.where', {
                    section: ltr(line.sectionNo),
                    clause: ltr(line.clause),
                    page: line.pageNo,
                  })}
                  {' · '}
                  {line.kind === null
                    ? t('required.kindUnknown')
                    : t(`submittals.kind.${line.kind}`)}
                </p>
                <p className="break-words">
                  <bdi lang="en">{line.excerpt}</bdi>
                </p>
              </div>
              {line.accepted ? (
                <Badge tone="success">{t('required.onList')}</Badge>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label={t('required.acceptLine', { clause: line.clause })}
                  onClick={() => {
                    setChosen(line);
                  }}
                >
                  {t('required.accept')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {chosen && (
        <AcceptDialog
          projectId={projectId}
          book={book}
          line={chosen}
          onClose={() => {
            setChosen(null);
          }}
        />
      )}
    </section>
  );
}
