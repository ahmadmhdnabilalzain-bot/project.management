import { compileForm, FormDefinitionError, resolveForm, type CompiledForm } from '@pm/forms';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { withNamespace } from '../../i18n/lazy-namespace';
import { FormSections } from '../forms/form-sections';
import type { Values } from '../forms/model';
import { formStrings } from '../forms/namespace';

const NOWHERE = { projectId: '', submissionId: '', files: [], mayAttach: false };

/** Null while the draft is unfinished: a title is missing, or a condition does not read. */
function compiled(document: unknown): CompiledForm | null {
  try {
    return compileForm(document);
  } catch (error) {
    if (error instanceof FormDefinitionError) return null;
    throw error;
  }
}

/** A preview belongs to no project: its place fields offer nothing. */
const NO_PLACES = { projectId: '', submissionId: '', places: [], morePlaces: false };

/** The form as whoever fills it in will see it; nothing typed here is kept. */
function Filled({ document }: { readonly document: unknown }) {
  const { t } = useTranslation('formBuilder');
  const [values, setValues] = useState<Values>({});
  const form = useMemo(() => compiled(document), [document]);
  if (form === null) return <p className="text-text-muted">{t('preview.unfinished')}</p>;
  return (
    <div className="flex flex-col gap-4">
      <FormSections
        definition={form.definition}
        values={values}
        resolution={resolveForm(form, values)}
        errors={new Map()}
        places={NO_PLACES}
        files={NOWHERE}
        onChange={setValues}
      />
    </div>
  );
}

export const Preview = withNamespace('forms', formStrings, Filled);
