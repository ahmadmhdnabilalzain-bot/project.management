import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, TextField } from '../../../components/ui';
import { useFormatters } from '../../../i18n/use-formatters';
import { MATCHES_LISTED, matching, type PickedElement } from './model-parts';

/** The way to an element without pointing at the picture: search, then choose. */
export function ElementList({
  elements,
  version,
  onPick,
}: {
  readonly elements: () => readonly PickedElement[];
  /** Changes when more of the model has arrived. */
  readonly version: number;
  readonly onPick: (element: PickedElement) => void;
}) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  const [isOpen, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [limit, setLimit] = useState(MATCHES_LISTED);
  // Read only when asked for: a model holds up to a hundred thousand of them.
  const { listed, total } = useMemo(
    () => matching(isOpen ? elements() : [], typed, limit),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` stands for what is read
    [isOpen, typed, limit, elements, version],
  );

  return (
    <details
      className="rounded-card border border-border p-4"
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary className="min-h-11 cursor-pointer font-semibold">{t('model.elementList')}</summary>
      <TextField
        label={t('model.search')}
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
          setLimit(MATCHES_LISTED);
        }}
      />
      <p role="status" className="mt-2 text-text-muted">
        {t('model.found', { shown: format.number(listed.length), total: format.number(total) })}
      </p>
      <ul className="max-h-64 overflow-y-auto">
        {listed.map((element) => (
          <li key={element.globalId}>
            <button
              type="button"
              className="min-h-11 w-full text-start break-words underline"
              onClick={() => {
                onPick(element);
              }}
            >
              <bdi>{element.name ?? element.tag ?? element.globalId}</bdi>
              <span className="text-text-muted">
                {' '}
                · <bdi>{element.ifcClass}</bdi>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {listed.length < total && (
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            setLimit(limit + MATCHES_LISTED);
          }}
        >
          {t('model.showMore')}
        </Button>
      )}
    </details>
  );
}
