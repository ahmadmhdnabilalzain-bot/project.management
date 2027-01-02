import { SEARCH_KINDS, SEARCH_QUERY_MAX, SEARCH_QUERY_MIN } from '@pm/contracts';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  TextField,
} from '../../components/ui';
import { useDocumentTitle } from '../../shell/use-document-title';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { useSearchResults } from './queries';
import { ResultGroup } from './results';
import { readView, type SearchView } from './view';

/** One search box over the project's records. The words are in the address, so a result is a link. */
export function SearchPage() {
  const { t } = useTranslation('search');
  useDocumentTitle(t('title'));
  const projectId = useProjectId() ?? '';
  const user = useSignedInUser();
  const view = readView(useSearch({ strict: false }));
  const results = useSearchResults(user, projectId, view);

  return (
    <>
      <PageHeader title={t('title')} description={t('hint')} />
      {/* Another address, such as "back", brings its own words into the box. */}
      <SearchBox key={view.q ?? ''} view={view} onSame={() => void results.refetch()} />
      {view.q !== undefined && view.q.length >= SEARCH_QUERY_MIN && (
        <div className="flex flex-col gap-6">
          <KindFilter view={view} />
          {results.error ? (
            <ErrorState
              title={t('errorTitle')}
              error={results.error}
              onRetry={() => void results.refetch()}
            />
          ) : results.data === undefined ? (
            <div role="status" aria-label={t('searching')}>
              <Skeleton className="h-40" />
            </div>
          ) : results.data.groups.length === 0 ? (
            <EmptyState headingLevel={2} title={t('noneTitle')} description={t('noneBody')} />
          ) : (
            <>
              <p role="status" className="text-sm text-text-muted">
                {results.data.total > 0
                  ? t('count', { count: results.data.total })
                  : t('noneWhole')}
              </p>
              {results.data.groups.map((group) => (
                <ResultGroup
                  key={group.kind}
                  group={group}
                  projectId={projectId}
                  isOnlyKind={view.kind !== undefined}
                />
              ))}
            </>
          )}
        </div>
      )}
    </>
  );
}

/** Sent with the Enter key or the button, never letter by letter: searches are counted. */
function SearchBox({ view, onSame }: { readonly view: SearchView; readonly onSame: () => void }) {
  const { t } = useTranslation('search');
  const navigate = useNavigate();
  const [words, setWords] = useState(view.q ?? '');
  const [isTooShort, setTooShort] = useState(false);

  function submit(event: SyntheticEvent) {
    event.preventDefault();
    const q = words.trim();
    setTooShort(q.length < SEARCH_QUERY_MIN);
    if (q.length < SEARCH_QUERY_MIN) return;
    if (q === view.q) onSame();
    else void navigate({ to: '.', search: { ...view, q } });
  }

  return (
    <form role="search" onSubmit={submit} className="mb-6 flex flex-wrap items-start gap-2">
      <TextField
        type="search"
        label={t('field')}
        isLabelHidden
        error={isTooShort ? t('tooShort') : undefined}
        value={words}
        maxLength={SEARCH_QUERY_MAX}
        enterKeyHint="search"
        dir="auto"
        onChange={(event) => {
          setWords(event.target.value);
        }}
        className="min-w-0 flex-1 basis-64"
      />
      <Button type="submit">{t('submit')}</Button>
    </form>
  );
}

/** One kind or all of them, as links, so that each has an address. */
function KindFilter({ view }: { readonly view: SearchView }) {
  const { t } = useTranslation('search');
  return (
    <nav aria-label={t('filterLabel')} className="flex flex-wrap border-b border-divider">
      {[undefined, ...SEARCH_KINDS].map((kind) => (
        <Link
          key={kind ?? 'all'}
          to="."
          search={kind ? { q: view.q, kind } : { q: view.q }}
          replace
          activeOptions={{ exact: true, includeSearch: true }}
          aria-current={view.kind === kind ? 'page' : undefined}
          className={`inline-flex min-h-11 items-center border-b-2 px-3 font-medium ${
            view.kind === kind
              ? 'border-accent text-text'
              : 'border-transparent text-text-muted hover:text-text'
          }`}
        >
          {kind ? t(`kind.${kind}`) : t('allKinds')}
        </Link>
      ))}
    </nav>
  );
}
