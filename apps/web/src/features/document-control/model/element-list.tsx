import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TextField } from '../../../components/ui';
import { useFormatters } from '../../../i18n/use-formatters';
import { matching, type PickedElement } from './model-parts';

/** The way to an element without pointing at the picture: search, then choose. */
export function ElementList({
  elements,
  version,
  onPick,
}: {
  readonly elements: () => readonly PickedElement[];
  /** Changes when what is on the screen does. */
  readonly version: string;
  readonly onPick: (element: PickedElement) => void;
}) {
  const { t } = useTranslation('document-control');
  const format = useFormatters();
  const [isOpen, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  // Read only when asked for: a model holds up to a hundred thousand of them.
  const { listed, total } = useMemo(
    () => matching(isOpen ? elements() : [], typed),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` stands for what is read
    [isOpen, typed, elements, version],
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
    </details>
  );
}
