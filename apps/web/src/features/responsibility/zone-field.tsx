import type { ResponsibilityDirectory } from '@pm/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, ErrorState, Select, TextField } from '../../components/ui';
import { useProjectId } from '../../shell/use-project-id';
import { useSignedInUser } from '../auth/session-context';
import { nameOf, placeOf } from './names';
import { useResponsibilityDirectory } from './queries';

const SEARCH_LENGTH = 80;

interface Props {
  readonly directory: ResponsibilityDirectory;
  readonly isArabic: boolean;
  /** A place's id; empty: every zone. */
  readonly value: string;
  readonly onChange: (value: string) => void;
}

const chosenFrom = (locations: ResponsibilityDirectory['locations'], isArabic: boolean) => {
  const place = placeOf(locations, isArabic);
  return locations
    .filter((location) => location.canBeChosen)
    .map((location) => ({
      value: location.id,
      label: place(location.id) ?? nameOf(location, isArabic),
    }));
};

/**
 * The zone of a new entry. A large project lists only its first places, so the others are found by
 * their code or name. The search is sent when asked for, not on every letter.
 */
export function ZoneField({ directory, isArabic, value, onChange }: Props) {
  const { t } = useTranslation('responsibility');
  const user = useSignedInUser();
  const projectId = useProjectId() ?? '';
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<{ value: string; label: string }>();
  const found = useResponsibilityDirectory(user, projectId, search);

  const shown = search === '' ? directory : found.data;
  const options = shown ? chosenFrom(shown.locations, isArabic) : [];
  // The chosen place stays offered when the next search does not hold it.
  if (picked?.value === value && !options.some((option) => option.value === value)) {
    options.unshift(picked);
  }
  const find = () => {
    setSearch(typed.trim());
  };

  return (
    <>
      {directory.placesTruncated && (
        <div className="flex flex-wrap items-end gap-2">
          <TextField
            label={t('place.find')}
            type="search"
            maxLength={SEARCH_LENGTH}
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              // Enter here searches; it must not save the entry.
              event.preventDefault();
              find();
            }}
          />
          <Button type="button" variant="secondary" isLoading={found.isFetching} onClick={find}>
            {t('place.search')}
          </Button>
        </div>
      )}
      {search !== '' && found.error && !found.data && (
        <ErrorState
          title={t('place.failed')}
          error={found.error}
          onRetry={() => void found.refetch()}
        />
      )}
      {search !== '' && found.data && options.length === 0 && (
        <p role="status" className="text-text-muted">
          {t('place.none')}
        </p>
      )}
      <Select
        label={t('field.zone')}
        placeholder={t('option.anyZone')}
        value={value}
        options={options}
        onChange={(event) => {
          const next = event.target.value;
          setPicked(options.find((option) => option.value === next));
          onChange(next);
        }}
      />
    </>
  );
}
