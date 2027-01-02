/** The state of the editor's form: what was typed, what the server holds, and what is wrong. */
import type { RequirementDraft } from '@pm/contracts';
import { useState } from 'react';
import { formOf, saveOf, type DraftForm, type FieldErrors } from './model';

export type RowListName = 'clauses' | 'makers' | 'certificates';

export function useDraftForm(draft: RequirementDraft) {
  const [form, setForm] = useState(() => formOf(draft));
  /** The form as it was last sent and accepted; anything typed since is unsaved. */
  const [savedForm, setSavedForm] = useState(form);
  const [errors, setErrors] = useState<FieldErrors>(new Map());

  const change = (changes: Partial<DraftForm>) => {
    setForm((current) => ({ ...current, ...changes }));
  };

  function changeRow<K extends RowListName>(
    list: K,
    key: string,
    changes: Partial<DraftForm[K][number]> | null,
  ) {
    setForm((current) => ({
      ...current,
      [list]:
        changes === null
          ? current[list].filter((row) => row.key !== key)
          : current[list].map((row) => (row.key === key ? { ...row, ...changes } : row)),
    }));
    if (changes !== null) return;
    // A row that goes takes its marks with it.
    setErrors(
      (current) =>
        new Map([...current].filter(([path]) => !path.startsWith(`body.${list}.${key}.`))),
    );
  }

  /** What to send, or `undefined` with the fields marked. */
  const check = () => {
    const result = saveOf(form);
    setErrors(result.ok ? new Map() : result.errors);
    return result.ok ? { body: result.save, sent: form } : undefined;
  };

  return {
    form,
    errors,
    isDirty: form !== savedForm,
    change,
    changeRow,
    check,
    markSaved: setSavedForm,
  };
}
