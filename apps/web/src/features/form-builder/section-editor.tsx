import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Heading, Select } from '../../components/ui';
import { FieldSettings, type Change } from './field-settings';
import {
  addField,
  BUILDER_FIELD_TYPES,
  moveField,
  moveSection,
  removeField,
  removeSection,
  titleSection,
  updateField,
  type BuilderFieldType,
  type BuilderSection,
} from './model';
import { MoveButtons } from './move-buttons';
import { WordsFields } from './words-field';

/** One part of the form: its title, its lines and the choice of a line to add. */
export function SectionEditor({
  section,
  index,
  count,
  isSigned,
  onChange,
}: {
  readonly section: BuilderSection;
  readonly index: number;
  readonly count: number;
  /** A form takes one signature, and it has one already. */
  readonly isSigned: boolean;
  readonly onChange: Change;
}) {
  const { t } = useTranslation('formBuilder');
  const [type, setType] = useState<BuilderFieldType>('check');
  const types = BUILDER_FIELD_TYPES.filter((one) => one !== 'signature' || !isSigned);
  const chosen = types.includes(type) ? type : 'check';
  const name = t('editor.part', { number: index + 1 });
  return (
    <section className="flex flex-col gap-4 border-t border-card-line pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Heading level={2} className="text-lg">
          {name}
        </Heading>
        <MoveButtons
          name={name}
          isFirst={index === 0}
          isLast={index === count - 1}
          onMove={(step) => {
            onChange((document) => moveSection(document, section.key, step));
          }}
          onRemove={() => {
            onChange((document) => removeSection(document, section.key));
          }}
        />
      </div>
      <WordsFields
        label={t('editor.partTitle')}
        value={section.title}
        onChange={(title) => {
          onChange((document) => titleSection(document, section.key, title));
        }}
      />
      <ol className="flex flex-col gap-3">
        {section.fields.map((field, position) => {
          const line = t('editor.line', {
            number: position + 1,
            type: t(`type.${field.type}`),
          });
          return (
            <li
              key={field.key}
              className="flex flex-col gap-3 rounded-lg border border-card-line p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Heading level={3} className="text-base">
                  {line}
                </Heading>
                <MoveButtons
                  name={line}
                  isFirst={position === 0}
                  isLast={position === section.fields.length - 1}
                  onMove={(step) => {
                    onChange((document) => moveField(document, field.key, step));
                  }}
                  onRemove={() => {
                    onChange((document) => removeField(document, field.key));
                  }}
                />
              </div>
              <WordsFields
                label={t('editor.question')}
                value={field.label}
                onChange={(label) => {
                  onChange((document) => updateField(document, field.key, { label }));
                }}
              />
              <FieldSettings field={field} onChange={onChange} />
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-end gap-3">
        <Select
          label={t('editor.lineType')}
          value={chosen}
          options={types.map((value) => ({ value, label: t(`type.${value}`) }))}
          onChange={(event) => {
            setType(event.target.value as BuilderFieldType);
          }}
        />
        <Button
          variant="secondary"
          onClick={() => {
            onChange((document) => addField(document, section.key, chosen));
          }}
        >
          {t('editor.addLine')}
        </Button>
      </div>
    </section>
  );
}
