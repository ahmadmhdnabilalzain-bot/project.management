import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { TextField } from '../../components/ui';
import { MAX_SEARCH_LENGTH } from './register-filters';

/** Long enough that typing does not send a request per letter. */
const SEARCH_PAUSE_MS = 400;

/** A register's search: applied after a pause in typing, or at once on Enter. */
export function SearchField({
  label,
  applied,
  onApply,
}: {
  readonly label: string;
  /** The search in the address, which may also change from elsewhere. */
  readonly applied: string;
  readonly onApply: (text: string) => void;
}) {
  const [text, setText] = useState(applied);
  const [seen, setSeen] = useState(applied);
  // The address changed from elsewhere (back, "clear filters"): show what it says.
  if (seen !== applied) {
    setSeen(applied);
    if (text.trim() !== applied) setText(applied);
  }
  const send = useRef<() => void>(() => undefined);
  useEffect(() => {
    send.current = () => {
      if (text.trim() !== applied) onApply(text);
    };
  });
  useEffect(() => {
    const timer = setTimeout(() => {
      send.current();
    }, SEARCH_PAUSE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [text]);

  return (
    <form
      role="search"
      className="min-w-48 flex-1"
      onSubmit={(event: SyntheticEvent) => {
        event.preventDefault();
        send.current();
      }}
    >
      <TextField
        type="search"
        label={label}
        isLabelHidden
        placeholder={label}
        value={text}
        maxLength={MAX_SEARCH_LENGTH}
        onChange={(event) => {
          setText(event.target.value);
        }}
      />
    </form>
  );
}
