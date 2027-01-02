import { useState } from 'react';

const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What the person changed stays; every other field is read from the record as it is now. */
export function rebased<V extends object>(typed: V, before: V, latest: V): V {
  const merged = { ...latest };
  for (const key of Object.keys(typed) as (keyof V)[]) {
    if (!isSame(typed[key], before[key])) merged[key] = typed[key];
  }
  return merged;
}

/**
 * A form starts from one version of the record and sends that version, so a change made meanwhile
 * is refused, not overwritten. After such a refusal the person may take the new version.
 */
export function useFormBase<R, V extends object>(record: R, valuesOf: (from: R) => V) {
  const [base, setBase] = useState(record);
  const [values, setValues] = useState(() => valuesOf(record));
  const takeLatest = () => {
    setValues(rebased(values, valuesOf(base), valuesOf(record)));
    setBase(record);
  };
  return { base, values, setValues, takeLatest };
}
