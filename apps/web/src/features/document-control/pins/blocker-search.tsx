/** For a register longer than the chooser reads: the server is asked for what matches. */
import { useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, TextField } from '../../../components/ui';

/** The shortest and longest words the register searches for (`listBlockersQuerySchema`). */
const LEAST = 2;
const MOST = 100;

interface Searching {
  readonly isCut: boolean;
  readonly onSearch: (words: string) => void;
}

export function BlockerSearch({ isCut, onSearch }: Searching) {
  const { t } = useTranslation('document-control');
  const [words, setWords] = useState('');
  const typed = words.trim();

  const search = (event: SyntheticEvent) => {
    event.preventDefault();
    if (typed === '' || typed.length >= LEAST) onSearch(typed);
  };

  return (
    <form role="search" onSubmit={search} className="flex flex-col gap-2">
      {isCut && <p role="status">{t('pins.cutBlockers')}</p>}
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 basis-40">
          <TextField
            type="search"
            label={t('pins.search')}
            value={words}
            maxLength={MOST}
            onChange={(event) => {
              setWords(event.target.value);
            }}
          />
        </div>
        <Button type="submit" variant="secondary">
          {t('pins.searchGo')}
        </Button>
      </div>
    </form>
  );
}
