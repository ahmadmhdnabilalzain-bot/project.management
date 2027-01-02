import {
  searchFormPlacesRoute,
  type FormPlace,
  type FormPlaceList,
  type FormSubmissionDetail,
} from '@pm/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { unexpectedAnswer } from '../../api/answers';
import { useApiClient } from '../../api/api-client-context';
import { Select } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import { SearchField } from '../document-control/search-field';
import { formsKey } from './queries';
import { useWords } from './words';

/** Where a location field finds its places. */
export interface PlaceSource extends Pick<FormSubmissionDetail, 'places' | 'morePlaces'> {
  readonly projectId: string;
  readonly submissionId: string;
}

interface PlaceFieldProps {
  readonly source: PlaceSource;
  readonly label: string;
  readonly hint: string | undefined;
  readonly error: string | undefined;
  readonly required: boolean;
  /** The id of the chosen place, or empty. */
  readonly value: string;
  readonly onChoose: (id: string) => void;
}

/** A choice of the places that came with the form and, on a large site, of any a search finds. */
export function PlaceField({ source, value, onChoose, ...shared }: PlaceFieldProps) {
  const { t } = useTranslation('forms');
  const words = useWords();
  const [q, setQ] = useState('');
  const search = usePlaceSearch(source, q.trim(), value);
  // A choice is kept by name, whatever is searched for afterwards.
  const [picked, setPicked] = useState<FormPlace>();
  const isUnreachable = search.isError || search.fetchStatus === 'paused';
  // Without words to search for, or without signal, what came with the form is offered too.
  const found = isUnreachable ? [] : (search.data?.items ?? []);
  const offered =
    q.trim() === '' || isUnreachable ? byId([...source.places, ...found]) : byId(found);
  const known = [search.data?.selected, picked].filter((place) => place != null);
  const chosen = [...source.places, ...found, ...known].find((place) => place.id === value);
  const places = chosen ? byId([chosen, ...offered]) : offered;
  return (
    <div className="flex flex-col gap-2">
      <Select
        {...shared}
        placeholder={t('fill.choose')}
        options={places.map((place) => ({ value: place.id, label: words.place(place) }))}
        value={value}
        onChange={(event) => {
          const id = event.target.value;
          setPicked(places.find((place) => place.id === id));
          onChoose(id);
        }}
      />
      {source.morePlaces && (
        <>
          <SearchField
            label={t('places.search', { field: shared.label })}
            applied={q}
            onApply={setQ}
          />
          <p role="status" className="text-sm text-text-muted">
            {isUnreachable
              ? t('places.unreachable')
              : search.data?.items.length === 0
                ? t('places.none')
                : search.data?.more === false
                  ? ''
                  : t('places.narrow')}
          </p>
        </>
      )}
    </div>
  );
}

/** Each place once, where it first stands. */
const byId = (places: readonly FormPlace[]): FormPlace[] => [
  ...new Map(places.map((place) => [place.id, place])).values(),
];

function usePlaceSearch(source: PlaceSource, q: string, selected: string) {
  const client = useApiClient();
  const user = useSignedInUser();
  const { projectId, submissionId } = source;
  return useQuery({
    enabled: source.morePlaces,
    queryKey: [...formsKey(user, projectId), 'places', submissionId, q, selected],
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }): Promise<FormPlaceList> => {
      const { data, status } = await client.call(searchFormPlacesRoute, {
        signal,
        params: { projectId, submissionId },
        query: { ...(q === '' ? {} : { q }), ...(selected === '' ? {} : { selected }) },
      });
      if (!('items' in data)) throw unexpectedAnswer(searchFormPlacesRoute.operationId, status);
      return data;
    },
  });
}
