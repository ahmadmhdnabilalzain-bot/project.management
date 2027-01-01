import type { FormPlace } from '@pm/contracts';
import type { FormDefinition, FormField, FormSection, Resolution } from '@pm/forms';
import { useTranslation } from 'react-i18next';
import { Button, Heading } from '../../components/ui';
import { FieldInput } from './field-input';
import type { FileContext } from './files-field';
import type { Update } from './use-draft';
import { fieldKey, rowsOf, withAnswer, type Row, type Values } from './model';
import { useWords } from './words';
import en from '../../locales/en/forms.json';

type Worded = keyof typeof en.error;
/** A code without words of its own is said as "not accepted". */
const worded = (code: string): Worded =>
  Object.hasOwn(en.error, code) ? (code as Worded) : 'FIELD_INVALID';

export interface SectionsProps {
  readonly definition: FormDefinition;
  readonly values: Values;
  readonly resolution: Resolution;
  readonly errors: ReadonlyMap<string, string>;
  readonly places: readonly FormPlace[];
  readonly files: FileContext;
  /** Changes are steps from what is there, so that a late one undoes nothing typed meanwhile. */
  readonly onChange: (update: Update<Values>) => void;
}

/** The form itself: its titled parts, with only the fields that show for these answers. */
export function FormSections(props: SectionsProps) {
  const words = useWords();
  return props.definition.sections.map((section) => (
    <section key={section.key} className="flex flex-col gap-4 border-t border-card-line pt-4">
      <Heading level={2} className="text-lg">
        {words(section.title)}
      </Heading>
      {section.repeat === undefined ? (
        <Fields
          {...props}
          section={section}
          from={props.values}
          onAnswer={(key, update) => {
            props.onChange((values) => withAnswer(values, key, update(values[key])));
          }}
        />
      ) : (
        <Rows {...props} section={section} />
      )}
    </section>
  ));
}

function Fields({
  section,
  row,
  from,
  onAnswer,
  ...props
}: SectionsProps & {
  readonly section: FormSection;
  readonly row?: Row;
  readonly from: Values;
  readonly onAnswer: (key: string, update: Update<unknown>) => void;
}) {
  const { t } = useTranslation('forms');
  const shown = (field: FormField) => props.resolution.visible.has(fieldKey(section, field, row));
  return section.fields.filter(shown).map((field) => {
    const name = fieldKey(section, field, row);
    const code = props.errors.get(name);
    return (
      <FieldInput
        key={name}
        field={field}
        answer={field.type === 'computed' ? props.resolution.computed.get(name) : from[field.key]}
        isRequired={props.resolution.required.has(name)}
        error={code === undefined ? undefined : t(`error.${worded(code)}`)}
        places={props.places}
        files={props.files}
        onChange={(update) => {
          onAnswer(field.key, update);
        }}
      />
    );
  });
}

function Rows({ section, ...props }: SectionsProps & { readonly section: FormSection }) {
  const { t } = useTranslation('forms');
  const rows = rowsOf(props.values, section);
  const write = (update: Update<readonly Row[]>) => {
    props.onChange((values) => withAnswer(values, section.key, update(rowsOf(values, section))));
  };
  return (
    <>
      {rows.map((row, index) => (
        <fieldset key={row.rowId} className="flex flex-col gap-3 border-s-4 border-divider ps-3">
          <legend className="text-sm font-medium">{t('fill.row', { number: index + 1 })}</legend>
          <Fields
            {...props}
            section={section}
            row={row}
            from={row}
            onAnswer={(key, update) => {
              write((now) =>
                now.map((held) =>
                  held.rowId === row.rowId
                    ? { ...withAnswer(held, key, update(held[key])), rowId: row.rowId }
                    : held,
                ),
              );
            }}
          />
          <Button
            variant="secondary"
            size="sm"
            className="self-start"
            onClick={() => {
              write((now) => now.filter((held) => held.rowId !== row.rowId));
            }}
          >
            {t('fill.removeRow', { number: index + 1 })}
          </Button>
        </fieldset>
      ))}
      {rows.length < (section.repeat?.max ?? 0) && (
        <Button
          variant="secondary"
          className="self-start"
          onClick={() => {
            const rowId = crypto.randomUUID();
            write((now) => [...now, { rowId }]);
          }}
        >
          {t('fill.addRow')}
        </Button>
      )}
    </>
  );
}
